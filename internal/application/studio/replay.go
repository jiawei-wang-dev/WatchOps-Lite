package studio

import (
	"context"
	"fmt"
	"strconv"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/operations"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/observability"
)

// Replay consumes the independently verified, redacted outputs of the existing
// Go Agent. There is no generic fallback to another product's sample.
func Replay(ctx context.Context, target Target, sel Selection, question string, bundle []byte) (*Report, error) {
	return InspectReplay(ctx, target, sel, question, bundle, nil)
}
func InspectReplay(ctx context.Context, target Target, sel Selection, question string, bundle []byte, emit func(Step)) (*Report, error) {
	if sel.Kind != "delivery_replay" || sel.Validate(target) != nil {
		return nil, ErrRange
	}
	readCtx, read := observability.StartSpan(ctx, "replay.verify_archive")
	a, err := operations.AnalyzeReplay(readCtx, bundle, false)
	if err != nil {
		observability.MarkError(read, "unavailable archive")
	}
	read.End()
	if err != nil {
		return nil, err
	}
	_, span := observability.StartSpan(ctx, "replay.link_references")
	r, err := makeReplayReport(a, sel, question, emit)
	if err != nil {
		observability.MarkError(span, "invalid correlation")
	}
	span.End()
	return r, err
}
func fromAnalysis(a *operations.ArchiveAnalysis, sel Selection, question string) (*Report, error) {
	return makeReplayReport(a, sel, question, nil)
}
func makeReplayReport(a *operations.ArchiveAnalysis, sel Selection, question string, emit func(Step)) (*Report, error) {
	if a == nil || len(a.Runs) < 4 || len(a.Steps) < 3 || a.Runs[2].Data == nil {
		return nil, ErrRange
	}
	before, after := a.Runs[2].Data, a.Runs[3].Data
	at := func(b *operations.ReplayData) string { return b.At.UTC().Format("15:04:05") }
	r := &Report{Selection: sel, Source: a.Source, Status: "limited", Focus: at(before), Window: before.At.UTC().Format("2006-01-02 15:04:05 UTC")}
	stepTitles := []Text{Tx("核对暂停期入库和积压", "Read the pause window"), Tx("逐条关联 XADD 与收帧", "Match XADD to frames"), Tx("核对实验文档与去重边界", "Check the experiment note"), Tx("复核修复后独立批次", "Verify a separate batch")}
	labels := map[string]Text{"batch": Tx("暂停期间", "Pause"), "route_lag": Tx("路由积压", "Route lag"), "store_lag": Tx("存储积压", "Store lag"), "worker_up": Tx("Worker 抓取", "Worker scrape"), "before_totals": Tx("修复前汇总", "Before"), "after_totals": Tx("修复后汇总", "After"), "note": Tx("Kafka 文档记录", "Kafka note"), "receipt": Tx("去重凭据", "Receipt")}
	ids := map[string]string{}
	for i, step := range a.Steps {
		if i >= len(stepTitles) {
			return nil, ErrRange
		}
		refs := []string{}
		for _, key := range step.Evidence {
			kind, source, time, state := "logs", "Redis · WebSocket", at(before), "neutral"
			if i == 0 {
				kind, source = "metrics", "Prometheus"
				if key == "batch" {
					source = "MySQL · WebSocket"
				}
			}
			if i == 2 {
				kind, source, time, state = "knowledge", "relayim-live-experiment.md", "2026-11-16", "reference"
			}
			if i == 3 && after != nil {
				time = at(after)
				if a.Verification == "passed" {
					state = "ok"
				}
			}
			label, known := labels[key]
			if !known {
				label = Tx("同一事件重入队", "Same event enqueued twice")
				state = "alert"
			}
			raw := a.Evidence[key]
			if raw == "" {
				return nil, ErrRange
			}
			id := r.Add(kind, label, source, time, raw, raw, state)
			refs = append(refs, id)
			ids[key] = id
		}
		r.AddStep(step.Tool, stepTitles[i], refs...)
		if emit != nil {
			emit(r.Steps[i])
		}
	}
	refs := func(keys ...string) []string {
		out := []string{}
		for _, k := range keys {
			if ids[k] != "" {
				out = append(out, ids[k])
			}
		}
		return out
	}
	r.Title = Tx("归档未能确认重复入队", "Duplicate enqueue not established")
	r.Body = Tx("可用批次仅支持下列观测。", "Only the observations below could be checked.")
	r.Next = Tx("核对消费重入与 Redis 去重写入的原子性。", "Review consumer retries and atomic deduplication at enqueue.")
	r.Limits = Tx("仅覆盖历史批次和恢复观测期，不能外推到线上。", "Historical batches and their recovery windows only. No production guarantee.")
	r.Verification = Tx("缺少通过校验的修复后对照。", "No verified post-fix comparison.")
	r.Refs = refs("before_totals")
	r.Timeline = []Event{{at(before), Tx("修复前批次 · UTC", "Original batch · UTC"), refs("batch", "before_totals")}}
	if a.Steps[1].Assessment == "duplicate_enqueue" {
		r.Status = "observed"
		r.Title = Tx(fmt.Sprintf("%d 条消息收到 %d 帧，存在重复入队", before.Unique, before.Unique+before.Extra), fmt.Sprintf("%d messages, %d frames · duplicate enqueue", before.Unique, before.Unique+before.Extra))
		r.Body = Tx("同一消息出现两次 XADD，客户端收到两帧相同事件。问题已出现在 Redis 写入环节。", "Two XADDs and two matching frames link the duplicate to enqueue.")
		r.Refs = r.Steps[1].Refs
		r.Hypotheses = append(r.Hypotheses, Hypothesis{"enqueue", Tx("Redis 重复入队", "Duplicate Redis enqueue"), "supported", r.Body, r.Refs, r.Next}, Hypothesis{"client", Tx("仅客户端重复渲染", "Client rendering only"), "unsupported", Tx("服务端已有重复写入记录。", "A server-side duplicate write was observed."), r.Refs, Tx("对照原始收帧时间。", "Check raw receive times.")})
		for i, m := range before.Messages {
			if m.SameEvent && m.Adds == 2 && len(m.Frames) == 2 {
				// The frame offset and the XADD interval are on different clocks.
				r.Timeline = append(r.Timeline, Event{fmt.Sprintf("+%.3f s", float64(m.Frames[1])/1000), Tx(fmt.Sprintf("MSG %02d 再次收帧 · 相对首帧", i+1), fmt.Sprintf("MSG %02d repeats · from first frame", i+1)), refs(fmt.Sprintf("before_msg_%02d", i+1))})
			}
		}
	}
	if a.Steps[2].Assessment == "documented_replay" && ids["receipt"] != "" {
		r.Limits = Tx("去重凭据有效期 7 天。仅验证归档批次，不保证超期重放或线上现状。", "Deduplication receipts expire in 7 days. Late retries and live traffic are unverified.")
		r.Hypotheses = append(r.Hypotheses, Hypothesis{"kafka", Tx("Kafka 重复发布", "Kafka published twice"), "unsupported", Tx("核验过的实验文档只记录 1 条 Kafka 消息。", "The reviewed note reports one Kafka record."), refs("note"), Tx("如需独立复核，补充原始分区记录。", "Collect partition records for independent verification.")})
	}
	if after != nil && ids["after_totals"] != "" {
		r.Baseline = at(before)
		r.Focus = at(after)
		r.Window = before.At.UTC().Format("2006-01-02 ") + at(before) + " – " + at(after) + " UTC"
		r.Timeline = append(r.Timeline, Event{at(after), Tx("修复后批次 · UTC", "Post-fix batch · UTC"), refs("after_totals")})
		metric := func(k string, name Text, x, y int) {
			status := "neutral"
			if k == "extra" && y < x {
				status = "ok"
			}
			r.Diff = append(r.Diff, Difference{k, name, strconv.Itoa(x), strconv.Itoa(y), fmt.Sprintf("%+d", y-x), "", status, ids["after_totals"]})
		}
		metric("extra", Tx("额外收帧", "Extra frames"), before.Extra, after.Extra)
		metric("unique", Tx("唯一送达", "Unique deliveries"), before.Unique, after.Unique)
		metric("frames", Tx("总收帧", "Total frames"), before.Unique+before.Extra, after.Unique+after.Extra)
		metric("missing", Tx("遗漏", "Missing"), before.Missing, after.Missing)
		if a.Verification == "passed" {
			r.Status = "verified"
			r.Verification = Tx(fmt.Sprintf("两批各入库 %d 条，暂停送达均为 0。额外收帧 %d → %d，仅本次复测通过。", before.Stored, before.Extra, after.Extra), fmt.Sprintf("%d stored per batch, none delivered during pause. Extra frames %d → %d in this test.", before.Stored, before.Extra, after.Extra))
			r.Refs = append(append([]string{}, r.Refs...), ids["after_totals"])
		}
	}
	outside := func() {
		r.Title = Tx("这份档案无法回答当前问题", "Outside this archive")
		r.Body = Tx("能核对历史批次的入队与收帧。要判断当前状态，需要同一服务的新观测。", "The archive covers delivery in past batches only. Check fresh observations for this service.")
		r.Status = "limited"
		r.Refs = nil
		r.Next = Tx("另查近期数据，核对同一消息的写入与投递。", "Start a separate recent query and correlate writes with deliveries.")
	}
	switch {
	case includes(question, "今天", "现在", "最新", "当前线上", "目前", "今日", "现网", "线上", "latest", "right now", "live status", "production", "currently", "today", "now?"):
		outside()
	case includes(question, "kafka", "凭据", "边界", "ttl", "去重", "limit", "receipt"):
		r.Title = Tx("实验文档与适用范围", "Experiment note and limits")
		r.Refs = refs("note", "receipt")
		if a.Steps[2].Assessment != "documented_replay" || ids["note"] == "" || ids["receipt"] == "" {
			r.Title = Tx("缺少可核对的实验文档", "Experiment note not available")
			r.Body = Tx("现有批次无法独立确认 Kafka 记录数与去重时限。", "The batches alone cannot verify the Kafka count or retention limit.")
			r.Status = "limited"
			r.Refs = nil
			r.Next = Tx("补充对应版本的实验文档或原始分区记录。", "Obtain the matching experiment note or partition records.")
		} else {
			r.Status = "observed"
			r.Body = Tx("实验文档记录了 1 条 Kafka 消息。可对照同一条消息的 Redis 写入次数。", "The experiment note reports one Kafka record. Check the subsequent enqueue step.")
			r.Next = Tx("如需独立验证 Kafka 条数，补充对应分区与偏移量的记录。", "Verify independently using partition and offset records.")
		}
	case includes(question, "为什么", "怎么导致", "原因", "根因", "why", "cause") && includes(question, "重复", "投递", "帧", "xadd", "入队", "duplicate", "delivery", "frame"):
		// Keep the enqueue finding in front of any requested before/after check.
	case includes(question, "修复", "验证", "fix", "verify", "复测"):
		r.Title = Tx("修复前后批次核对", "Before and after")
		r.Body = r.Verification
		r.Refs = refs("before_totals", "after_totals")
		if a.Verification != "passed" {
			r.Status = "limited"
		}
	case includes(question, "cpu", "live", "p95", "吞吐量") || !includes(question, "消息", "帧", "排查", "投递", "入队", "归档", "回放", "重复", "xadd", "redis", "证据", "frame", "replay", "archive", "duplicate", "delivery", "message", "log", "调查", "原因", "日志"):
		outside()
	}
	return r, r.Check()
}
