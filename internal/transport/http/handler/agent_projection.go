package handler

import (
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/studio"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/transport/http/dto"
)

func agentProjection(t savedTurn) *studio.Report {
	tx := studio.Tx
	r := &studio.Report{Selection: studio.Selection{Kind: "agent"}, Source: "agent", Window: t.Window.From + " – " + t.Window.To, Status: "limited", Title: tx("没有可确认现状的观测", "No verifiable live observations"), Limits: tx("模拟信号与参考资料不证明现场状态。", "Simulations and references do not establish current health."), Next: tx("补充同服务、同窗口的日志与指标。", "Collect logs and metrics for this service and interval."), Verification: tx("本轮没有修复前后观测。", "No before/after evidence in this turn.")}
	var res dto.MultiAgentResponse
	if t.Error != "" || json.Unmarshal(t.Response, &res) != nil {
		r.Title = tx("执行失败", "Execution failed")
		r.Body = tx(t.Error, t.Error)
		r.Status = "failed"
		return r
	}
	last := res.Metadata["final_diagnosis"]
	data, _ := json.Marshal(last)
	var diag struct {
		Summary string `json:"summary"`
		Refs    []struct {
			ID      string `json:"id"`
			Origin  string `json:"evidence_origin"`
			Status  string `json:"data_status"`
			Type    string `json:"type"`
			Confirm bool   `json:"can_confirm_current_fact"`
		} `json:"evidence_refs"`
	}
	_ = json.Unmarshal(data, &diag)
	if len(res.Answer.Evidence) == 0 {
		res.Answer.Evidence = res.Evidence
	}
	lookup := map[string]string{}
	var live, sim, logs []string
	counts := map[string]int{}
	// Tool runs can retain a knowledge document's original internal ID.
	// The hypothesis evaluator uses its own citation namespace and may sort
	// evidence differently. Never resolve either reference by display order.
	rawCounts, citeCounts := map[string]int{}, map[string]int{}
	citations := map[string]string{}
	liveIDs := map[string]bool{}
	for _, item := range res.Answer.Evidence {
		counts[item.ID]++
		rawCounts[item.ID]++
		if orig, _ := item.Metadata["source_internal_id"].(string); orig != "" && orig != item.ID && item.SourceType == "knowledge" {
			rawCounts[orig]++
		}
		if cit, _ := item.Metadata["citation_id"].(string); cit != "" {
			citeCounts[cit]++
		}
	}
	for _, e := range res.Answer.Evidence {
		kind, source := e.SourceType, e.SourceName
		if source == "" {
			source = "Go · " + kind
		}
		svc, _ := e.Metadata["service"].(string)
		if svc == "" {
			svc = e.ResourceID
		}
		proj, _ := e.Metadata["project_id"].(string)
		match := (t.Service == "" || strings.EqualFold(svc, t.Service)) && (proj == "" || proj == t.Project)
		// A reference can use a document ID as its resource, but cannot name another service.
		explicit, _ := e.Metadata["service"].(string)
		foreign := (proj != "" && proj != t.Project) || (t.Service != "" && explicit != "" && !strings.EqualFold(t.Service, explicit))
		if foreign {
			continue
		}
		when := "—"
		inRange := false
		if e.TimeRange != nil {
			from, e1 := time.Parse(time.RFC3339, e.TimeRange.From)
			to, e2 := time.Parse(time.RFC3339, e.TimeRange.To)
			start, e3 := time.Parse(time.RFC3339, t.Window.From)
			end, e4 := time.Parse(time.RFC3339, t.Window.To)
			inRange = e1 == nil && e2 == nil && e3 == nil && e4 == nil && !from.After(to) && !from.Before(start) && !to.After(end)
			when = e.TimeRange.From + " – " + e.TimeRange.To
		}
		mock := e.Metadata["mode"] == "mock" || strings.HasPrefix(source, "mock-") || strings.HasPrefix(source, "demo-")
		n, ok := 0, false
		for _, ref := range diag.Refs {
			if ref.ID == e.ID {
				n++
				ok = ref.Confirm && ref.Origin == "live" && ref.Status == "available" && (ref.Type == "" || ref.Type == kind)
			}
		}
		status := "unknown"
		switch {
		case e.ID == "" || counts[e.ID] != 1 || strings.TrimSpace(e.Content) == "" || n > 1:
			status = "unknown"
		case kind == "knowledge" || kind == "memory" || kind == "long_term_memory" || kind == "topology":
			status = "reference"
		case !match || (e.TimeRange != nil && !inRange):
			status = "outside"
		case mock:
			status = "simulation"
		case ok && inRange && (e.Metadata["data_status"] == nil || e.Metadata["data_status"] == "available") && e.Metadata["fallback_used"] != true && (kind == "metrics" || kind == "logs" || kind == "traces" || kind == "alerts"):
			status = "live"
		}
		raw, _ := json.MarshalIndent(e, "", "  ")
		id := r.Add(kind, tx(kind, kind), source, when, e.Content, string(raw), status)
		if counts[e.ID] == 1 && e.ID != "" {
			if rawCounts[e.ID] == 1 {
				lookup[e.ID] = id
			}
			if orig, _ := e.Metadata["source_internal_id"].(string); orig != "" && rawCounts[orig] == 1 && kind == "knowledge" {
				lookup[orig] = id
			}
			if cit, _ := e.Metadata["citation_id"].(string); cit != "" && citeCounts[cit] == 1 {
				citations[cit] = id
				liveIDs[id] = status == "live"
			}
		}
		switch status {
		case "live":
			live = append(live, id)
		case "simulation":
			sim = append(sim, id)
			if kind == "logs" && strings.Contains(strings.ToLower(e.Content), "upstream timeout") {
				logs = append(logs, id)
			}
		}
	}
	projectHypotheses(r, res.Metadata["hypotheses"], citations, liveIDs)
	for _, run := range res.ToolRuns {
		refs := []string{}
		for _, ref := range run.EvidenceIDs {
			if id := lookup[ref]; id != "" && !slices.Contains(refs, id) {
				refs = append(refs, id)
			}
		}
		state := "ok"
		if !run.Success {
			state = "failed"
		} else if len(refs) == 0 {
			state = "missing"
		}
		r.Steps = append(r.Steps, studio.Step{Tool: run.Tool, Label: tx(run.Tool, run.Tool), Refs: refs, State: state})
	}
	for _, event := range t.Events {
		switch event.Type {
		case "workflow_started", "tool_call_completed", "tool_call_failed", "final_answer", "workflow_failed", "multi_agent_started", "multi_agent_completed", "agent_step_completed":
			r.Timeline = append(r.Timeline, studio.Event{At: event.Received.UTC().Format("15:04:05.000"), Label: tx(event.Type, event.Type)})
		}
	}
	switch {
	case len(live) > 0:
		r.Source = "observations"
		r.Status = "observed"
		r.Refs = live
		r.Title = tx("已找到当前窗口的观测", "Observations found in this interval")
		r.Body = tx("请核对引用中的数值和时间。", "Check the values and timestamps in the citations.")
		for _, e := range r.Evidence {
			if e.ID == live[0] {
				r.Body = tx(e.Value, e.Value)
			}
		}
	case len(logs) > 0:
		r.Source = "mock"
		r.Title = tx("模拟日志中出现上游超时", "Simulated upstream timeouts")
		r.Refs = logs
		r.Body = tx("该结果来自演练日志，缺少对应的实际请求与链路记录。", "Demo logs only. Request-level observations and traces are missing.")
	case len(sim) > 0:
		r.Source = "mock"
		r.Title = tx("只查到模拟记录，现场仍待核实", "Simulation only. Live status unverified.")
		r.Refs = sim
		for _, e := range r.Evidence {
			if e.ID == sim[0] {
				r.Body = tx(e.Value, e.Value)
			}
		}
	case len(r.Evidence) == 0 && len(res.Answer.Evidence) == 0:
		if diag.Summary != "" {
			r.Body = tx(diag.Summary, diag.Summary)
		} else if len(res.Answer.Conclusion) > 0 {
			r.Body = tx(res.Answer.Conclusion[0].Text, res.Answer.Conclusion[0].Text)
		}
	default:
		r.Body = tx("本轮证据只作参考，不能判定当前状态。", "These references cannot establish live health.")
	}
	return r
}

var hypothesisID = regexp.MustCompile(`^H[1-9][0-9]{0,3}$`)

var hypothesisLabels = map[string]string{
	"upstream dependency timeout": "上游依赖超时", "database failure": "数据库故障",
	"deployment regression": "发布回归", "traffic spike or overload": "流量突增或过载",
	"slow downstream dependency": "下游依赖变慢", "database bottleneck": "数据库瓶颈",
	"connection pool exhaustion": "连接池耗尽", "external API latency": "外部接口延迟",
	"slow span dependency": "依赖调用耗时过长", "lock or contention": "锁竞争",
	"serialization or network overhead": "序列化或网络开销",
}

func projectHypotheses(r *studio.Report, payload any, citations map[string]string, live map[string]bool) {
	if payload == nil {
		return
	}
	b, err := json.Marshal(payload)
	var set struct {
		Items []struct {
			ID      string   `json:"id"`
			Title   string   `json:"title"`
			State   string   `json:"status"`
			Refs    []string `json:"supporting_evidence"`
			Missing []string `json:"missing_evidence"`
		} `json:"items"`
	}
	if err != nil || json.Unmarshal(b, &set) != nil {
		return
	}
	counts := map[string]int{}
	for _, h := range set.Items {
		counts[h.ID]++
	}
	for _, h := range set.Items {
		title, ok := hypothesisLabels[h.Title]
		if !ok || !hypothesisID.MatchString(h.ID) || counts[h.ID] != 1 || len(r.Hypotheses) >= 12 {
			continue
		}
		out := studio.Hypothesis{ID: h.ID, Title: studio.Tx(title, h.Title), State: "missing",
			Why:  studio.Tx("没有可核对的同范围引用。", "No matching references in scope."),
			Next: studio.Tx("核对同服务、同窗口的观测。", "Check observations for the same service and window.")}
		verified := true
		for _, ref := range h.Refs {
			id := citations[ref]
			if !live[id] {
				verified = false
			}
			if id != "" && !slices.Contains(out.Refs, id) {
				out.Refs = append(out.Refs, id)
			}
		}
		if len(h.Refs) > 0 && len(out.Refs) == 0 {
			continue
		}
		if len(out.Refs) > 0 {
			out.State = "open"
			out.Why = studio.Tx("规则匹配到相关线索。模拟和参考资料不能证明现场根因。", "The rule matched related clues. Mock and reference data cannot establish a live cause.")
			if verified {
				out.Why = studio.Tx("存在相关观测，仍需排除其他解释。", "Related observations exist. Check competing explanations.")
				if h.State == "supported" && len(out.Refs) >= 2 {
					out.State = "supported"
				}
			}
		}
		if len(h.Missing) > 0 {
			var missing []string
			for _, word := range h.Missing {
				if len(missing) < 4 && len(word) <= 32 && word != "" {
					missing = append(missing, word)
				}
			}
			if len(missing) > 0 {
				out.Next = studio.Tx("补查缺少的信号 · "+strings.Join(missing, "、"), "Check missing signals · "+strings.Join(missing, ", "))
			}
		}
		r.Hypotheses = append(r.Hypotheses, out)
	}
}
