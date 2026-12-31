package studio

import (
	"context"
	"fmt"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/observability"
	"math"
	"sort"
	"strings"
)

func Clock(offset int) string { return fmt.Sprintf("%02d:%02d", (630+offset)/60, (630+offset)%60) }
func period(p []Point) string {
	if len(p) == 0 {
		return ""
	}
	if len(p) == 1 {
		return Clock(p[0].T)
	}
	return Clock(p[0].T) + " – " + Clock(p[len(p)-1].T)
}

type measurement struct {
	key   string
	title Text
	unit  string
	get   func(Point) float64
}

var fields = []measurement{
	{"error", Tx("错误率", "Error rate"), "%", func(p Point) float64 { return p.Error }},
	{"latency", Tx("P95 时延", "P95 latency"), " ms", func(p Point) float64 { return float64(p.Latency) }},
	{"usage", Tx("CPU 使用率", "CPU use"), "%", func(p Point) float64 { return float64(p.CPU) }},
	{"rate", Tx("吞吐量", "Throughput"), " req/s", func(p Point) float64 { return float64(p.Rate) }},
}

func (m measurement) format(n float64) string {
	if m.key == "error" {
		return fmt.Sprintf("%.2f%%", n)
	}
	return fmt.Sprintf("%.0f%s", n, m.unit)
}
func (m measurement) peak(p []Point) (float64, int) {
	val, t := -1.0, 0
	for _, x := range p {
		if m.get(x) > val {
			val, t = m.get(x), x.T
		}
	}
	return val, t
}
func (m measurement) limit() float64 {
	for _, d := range dataset.Measures {
		if d.Key == m.key {
			return d.Limit
		}
	}
	return 0
}
func (m measurement) change(x, y float64) string {
	if m.key == "error" {
		// Use the displayed percentage values; the original counts stay in the fact.
		return fmt.Sprintf("%+.2f pp", (math.Round(y*100)-math.Round(x*100))/100)
	}
	if m.key == "usage" {
		return fmt.Sprintf("%+.0f pp", y-x)
	}
	return fmt.Sprintf("%+.0f%s", y-x, m.unit)
}
func Sample(t Target, sel Selection, question string) (*Report, error) {
	return InspectSample(context.Background(), t, sel, question, nil)
}

// InspectSample reports each completed check when it is made. Trace time
// describes this local computation, not the clock on the source samples.
func InspectSample(ctx context.Context, t Target, sel Selection, question string, emit func(Step)) (*Report, error) {
	checkpoint := func(r *Report) {
		if emit != nil {
			emit(r.Steps[len(r.Steps)-1])
		}
	}
	_, resolve := observability.StartSpan(ctx, "sample.resolve_scope")
	if sel.Kind != "sample" || sel.Validate(t) != nil || len(t.Samples) != 216 {
		observability.MarkError(resolve, "invalid capture")
		resolve.End()
		return nil, ErrRange
	}
	lo, hi := sel.Bounds()
	window := t.Samples[195+sel.At-sel.Span : 196+sel.At]
	selected := t.Samples[195+lo : 196+hi]
	var prev []Point
	if sel.Begin() >= len(selected) {
		prev = window[sel.Begin()-len(selected) : sel.Begin()]
	}
	r := &Report{Selection: sel, Source: "simulation", Window: period(selected), Baseline: period(prev), Series: window, Status: "observed"}
	r.AddStep("resolve_scope", Tx("固定服务和采样窗口", "Pin service and sample range"))
	resolve.End()
	checkpoint(r)
	metricCtx, metrics := observability.StartSpan(ctx, "sample.query_metrics")
	refs := []string{}
	var hit, other []string
	for _, m := range fields {
		_, measure := observability.StartSpan(metricCtx, "metric."+m.key)
		v, at := m.peak(selected)
		row := Difference{Key: m.key, Label: m.title, Before: "—", After: m.format(v), Delta: "—", State: "neutral"}
		raw := map[string]any{"source": "simulation", "service": t.ID, "metric": m.key, "stat": "minute_max", "window": r.Window, "peak_at": Clock(at), "value": v}
		if lim := m.limit(); lim > 0 {
			raw["threshold"] = lim
			row.Limit = m.format(lim)
			row.State = "ok"
			if v >= lim {
				row.State = "alert"
				hit = append(hit, m.title[0])
				other = append(other, m.title[1])
			}
		}
		if len(prev) > 0 {
			x, b := m.peak(prev)
			row.Before = m.format(x)
			row.Delta = m.change(x, v)
			raw["baseline"] = map[string]any{"window": r.Baseline, "value": x, "peak_at": Clock(b)}
		}
		if m.key == "error" {
			raw["total"] = t.Samples[195+at].Requests
			raw["failed"] = t.Samples[195+at].Bad
		}
		row.Ref = r.Add("metrics", row.Label, "simulation · "+t.Name, Clock(at), row.After, jsonText(raw), row.State)
		refs = append(refs, row.Ref)
		r.Diff = append(r.Diff, row)
		measure.End()
	}
	metrics.End()
	r.AddStep("query_metrics", Tx("核对四项分钟采样", "Read four sampled signals"), refs...)
	checkpoint(r)
	_, compare := observability.StartSpan(ctx, "sample.compare_windows")
	if len(prev) > 0 {
		r.AddStep("compare_windows", Tx("对比前一等长窗口", "Compare with preceding window"), refs...)
	} else {
		r.Steps = append(r.Steps, Step{"compare_windows", Tx("窗口内前序采样不足", "Insufficient baseline"), nil, "missing"})
	}
	r.Focus = r.Window
	r.Refs = refs[:2]
	d := r.Diff
	if len(hit) > 0 {
		r.Title = Tx(r.Focus+"，"+strings.Join(hit, "、")+"超限", r.Focus+" · "+strings.Join(other, ", ")+" above threshold")
		r.Refs = nil
		for _, v := range d {
			if v.State == "alert" {
				r.Refs = append(r.Refs, v.Ref)
			}
		}
	} else {
		r.Title = Tx(r.Focus+"，有阈值的 3 项均未越线", r.Focus+" · All three threshold checks passed")
		r.Refs = refs[:3]
	}
	if len(prev) > 0 {
		r.Body = Tx(fmt.Sprintf("相比 %s，错误率 %s → %s，P95 %s → %s。", r.Baseline, d[0].Before, d[0].After, d[1].Before, d[1].After),
			fmt.Sprintf("Compared with %s, errors %s → %s and P95 %s → %s.", r.Baseline, d[0].Before, d[0].After, d[1].Before, d[1].After))
	} else {
		r.Body = Tx("错误率 "+d[0].After+"，P95 "+d[1].After+"。当前视窗没有完整的前序对照。", "Errors "+d[0].After+", P95 "+d[1].After+". No full baseline in this view.")
	}
	if len(selected) > 1 {
		r.Body = Tx("按区间内每项分钟峰值比较。"+r.Body[0], "Each metric uses its highest minute. "+r.Body[1])
	}
	compare.End()
	checkpoint(r)
	_, check := observability.StartSpan(ctx, "sample.check_limits")
	r.Limits = Tx("只有模拟聚合指标，无法判断具体错误类型或上游责任。", "Simulated aggregates cannot identify the error type or upstream cause.")
	r.Next = Tx("按同一时段查错误日志，再用请求 ID 关联慢 Trace。", "Check logs in the same interval and correlate slow traces by request ID.")
	cpuState := "unsupported"
	if d[2].State == "alert" {
		cpuState = "supported"
	}
	r.Hypotheses = []Hypothesis{
		{"timeout", Tx("上游请求超时", "Upstream timeout"), "open", Tx("P95 描述耗时分布，不能区分超时与其他错误。", "P95 alone cannot distinguish a timeout from another error."), refs[:2], r.Next},
		{"cpu", Tx("CPU 触发阈值", "CPU threshold breached"), cpuState, Tx("CPU 峰值 "+d[2].After+"，阈值 "+d[2].Limit+"。", "CPU peak "+d[2].After+" vs "+d[2].Limit+" threshold."), refs[2:3], Tx("核对实例级限流与单核热点，不能仅凭均值归因。", "Inspect throttling and per-core load before assigning cause.")},
		{"deploy", Tx("版本变更相关", "Recent deployment"), "missing", Tx("该样本未包含发布事件。", "Deployment records are not present."), nil, Tx("核对部署时间和新旧版本错误率。", "Compare deployment time and errors by version.")},
	}
	if len(prev) > 0 {
		r.Timeline = append(r.Timeline, Event{r.Baseline, Tx("前序对照", "Baseline"), refs})
	}
	first, last := -1, -1
	for i, p := range window {
		if p.Severity != 0 {
			if first < 0 {
				first = i
			}
			last = i
		}
	}
	if first >= 0 {
		onset := Tx("窗口内首次超限", "First breach in view")
		if first == 0 {
			onset = Tx("窗口开始时已超限", "Already above threshold at window start")
		}
		r.Timeline = append(r.Timeline, Event{Clock(window[first].T), onset, nil})
	}
	r.Timeline = append(r.Timeline, Event{r.Window, Tx("当前选区", "Selection"), refs})
	r.Verification = Tx("选区内无超限信号，无法验证修复。", "No breach selected. A fix cannot be verified.")
	if len(hit) > 0 {
		r.Verification = Tx("窗口内没有足够的后续正常采样，不能判定恢复。", "Not enough subsequent normal samples to establish recovery.")
		if last >= sel.Point && last+3 < len(window) {
			at := Clock(window[last+1].T)
			r.Verification = Tx(at+" 起至少 3 个连续分钟未超限。仅确认信号回落，缺少修复变更记录。", "At least three consecutive samples below thresholds from "+at+". No change record establishes a fix.")
			r.Timeline = append(r.Timeline, Event{at, Tx("观测到连续回落", "Sustained recovery observed"), nil})
		}
	}
	r.Timeline = append(r.Timeline, Event{period(window[len(window)-1:]), Tx("窗口末次采样", "Last sample"), nil})
	sortEvents(r)
	r.AddStep("check_limits", Tx("检查阈值和缺失证据", "Check thresholds and missing evidence"), refs[:3]...)
	check.End()
	checkpoint(r)
	_, answer := observability.StartSpan(ctx, "sample.answer")
	// Answer only what this capture can support. No synthetic log, trace, or deployment.
	switch {
	case includes(question, "日志", "log", "trace", "超时", "timeout", "调用链", "上游", "数据库", "数据库连接"):
		r.Title = Tx("仅凭这组指标无法确认故障原因", "These metrics cannot establish a cause")
		if includes(question, "日志", "log") {
			r.Title = Tx("这个模拟窗口没有请求日志", "No request logs for this simulated range")
		}
		if includes(question, "超时", "timeout") {
			r.Title = Tx("尚不能证明请求超时", "A timeout is not proven")
		}
		r.Body = Tx(r.Focus+" 的 P95 为 "+d[1].After+"，错误率为 "+d[0].After+"。需要在同一时间窗核对错误码与请求链路。", r.Focus+" · P95 "+d[1].After+", errors "+d[0].After+". Check error codes and traces for this interval.")
		r.Refs = refs[:2]
		r.Status = "limited"
	case includes(question, "峰值", "最高", "最大值", "peak", "maximum", "highest"):
		var names, namesEN []string
		var want []measurement
		phrases := [][]string{{"错误率", "错误", "失败率", "error"}, {"p95", "时延", "延迟", "latency"}, {"cpu", "负载"}, {"吞吐", "流量", "qps", "tps", "throughput"}}
		for i, options := range phrases {
			if includes(question, options...) {
				want = append(want, fields[i])
			}
		}
		if len(want) == 0 {
			want = fields[:2]
		}
		r.Refs = nil
		for _, f := range want {
			v, at := f.peak(window)
			value, when := f.format(v), Clock(at)
			ref := r.Add("metrics", Tx("窗口"+f.title[0]+"峰值", "Peak "+f.title[1]), "simulation · "+t.Name, when, value, jsonText(map[string]any{"source": "simulation", "service": t.ID, "metric": f.key, "stat": "window_peak", "at": when, "value": v, "window": period(window)}), "neutral")
			r.Refs = append(r.Refs, ref)
			names = append(names, fmt.Sprintf("%s %s 最高 %s", when, f.title[0], value))
			namesEN = append(namesEN, fmt.Sprintf("%s peaked at %s at %s", f.title[1], value, when))
		}
		r.Title = Tx(strings.Join(names, "，"), strings.Join(namesEN, ", "))
		r.Body = Tx("比较范围 "+period(window)+"。当前选区保持在 "+r.Focus+"。", "Compared "+period(window)+". Selection remains "+r.Focus+".")
		r.AddStep("window_peak", Tx("按指标查找窗口峰值", "Find per-metric peaks"), r.Refs...)
	case includes(question, "cpu", "资源", "负载"):
		r.Title = Tx("CPU 未超限，"+d[2].After+" 低于 "+d[2].Limit, "CPU below threshold · "+d[2].After+" vs "+d[2].Limit)
		if d[2].State == "alert" {
			r.Title = Tx("CPU 已触发阈值，"+d[2].After+" ≥ "+d[2].Limit, "CPU threshold reached · "+d[2].After+" ≥ "+d[2].Limit)
		}
		r.Body = r.Hypotheses[1].Next
		r.Refs = refs[2:3]
		r.Next = Tx("按实例核对容器 CPU throttling。", "Inspect per-instance CPU throttling.")
	case includes(question, "恢复", "修复", "好了吗", "recover", "fixed", "正常了吗"):
		r.Title = Tx("修复效果仍需核实", "Remediation still needs verification")
		r.Body = r.Verification
		r.Next = Tx("扩大观察窗口，并标记实际变更时间。", "Extend the window and check the actual change time.")
	case includes(question, "吞吐", "流量", "tps", "qps", "rate per", "throughput"):
		r.Title = Tx("选区吞吐量 "+d[3].After, "Selected throughput "+d[3].After)
		r.Refs = refs[3:]
		r.Body = Tx("未设置吞吐量阈值，不能据此判断服务健康。", "Throughput has no threshold. It does not determine service health.")
	case includes(question, "何时", "什么时候", "起点", "when", "开始", "起始") && first >= 0:
		r.Title = Tx(Clock(window[first].T)+" 是窗口内最早的越线样本", Clock(window[first].T)+" is the first breach in this view")
		if first == 0 {
			r.Body = Tx("窗口开始时已异常，起点可能更早。", "The incident may have begun before this window.")
		}
		ref := r.Add("metrics", Tx("最早越线", "First breach"), "simulation · "+t.Name, Clock(window[first].T), fmt.Sprintf("%.2f%% · %d ms", window[first].Error, window[first].Latency), jsonText(window[first]), "alert")
		r.Refs = []string{ref}
		r.AddStep("first_breach", Tx("查找窗口最早越线", "Find first breach"), ref)
	case !includes(question, "异常", "选中", "指标", "对比", "核对", "错误", "时延", "延迟", "p95", "变化", "观察", "调查", "故障", "比较", "信号", "分析", "反证", "排查", "证据", "error", "latency", "investigate", "metric", "signal", "compare", "change", "evidence", "verify", "anomaly", "range", "breach", "正常"):
		r.Title = Tx("采样无法直接回答这个问题", "The sample cannot answer this question")
		r.Status = "limited"
		r.Next = Tx("可追问窗口峰值、CPU、错误率或恢复情况。", "Ask about peak P95, CPU, errors or recovery.")
	}
	answer.End()
	if len(r.Steps) > 4 {
		checkpoint(r)
	}
	_, verify := observability.StartSpan(ctx, "sample.verify_references")
	err := r.Check()
	if err != nil {
		observability.MarkError(verify, "invalid references")
	}
	verify.End()
	return r, err
}
func sortEvents(r *Report) {
	sort.SliceStable(r.Timeline, func(i, j int) bool { return r.Timeline[i].At < r.Timeline[j].At })
}
