package operations

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/observability"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/agent/control"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/agent/eino"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/evidence"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/intent"
	rt "github.com/jiawei-wang-dev/WatchOps-Lite/internal/tool/runtime"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/common"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/knowledge"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/logs"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/metrics"
)

// The snapshot and experiment note are independently reviewed. Neither arbitrary
// local text nor tool arguments supplied by the browser enter the agent.
const snapshotHash = "8b5ccae0080770e2697ae2929e10b273493558d59cddfe495164636d2edc1dae"
const noteHash = "03dbbee39ceb79d96785c1c3a3c01f677d52d70b67dba42ba6c05834dfa497d4"
const archiveQuestion = "RelayIM message-worker duplicate deliveries"

var ErrTraceUnavailable = errors.New("verified trace unavailable")

type AnalysisStep struct {
	Tool       string   `json:"tool"`
	Assessment string   `json:"assessment"`
	Evidence   []string `json:"evidence"`
}
type ArchiveAnalysis struct {
	Source       string            `json:"source"`
	Mode         string            `json:"mode"`
	Started      time.Time         `json:"started"`
	ElapsedUS    int64             `json:"elapsedUs"`
	Runs         []ReplayRun       `json:"runs"`
	Steps        []AnalysisStep    `json:"steps"`
	Evidence     map[string]string `json:"evidence"`
	Verification string            `json:"verification"`
}

func AnalyzeReplay(ctx context.Context, snapshot []byte, bundled bool) (*ArchiveAnalysis, error) {
	return analyzeReplay(ctx, reportDir, "docs/relayim-live-experiment.md", snapshot, bundled)
}

func analyzeReplay(ctx context.Context, dir, note string, snapshot []byte, bundled bool) (*ArchiveAnalysis, error) {
	start := time.Now()
	out := &ArchiveAnalysis{Source: "archive", Started: start.UTC(), Evidence: map[string]string{}, Verification: "unavailable"}
	if !bundled {
		out.Runs = replayFrom(dir)
		bundled = true
		for _, r := range out.Runs {
			if r.State != "missing" {
				bundled = false
				break
			}
		}
	}
	if bundled {
		if fmt.Sprintf("%x", sha256.Sum256(snapshot)) != snapshotHash || json.Unmarshal(snapshot, &out.Runs) != nil {
			return nil, ErrTraceUnavailable
		}
		out.Source = "snapshot"
	}
	before, after := out.Runs[2].Data, out.Runs[3].Data
	if before == nil {
		return nil, ErrTraceUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if err := out.check(ctx, before, note, false); err != nil {
		return nil, err
	}
	if after != nil && after.At.After(before.At) {
		if err := out.check(ctx, after, note, true); err != nil {
			return nil, err
		}
		out.Verification = "inconclusive"
		if out.Steps[1].Assessment == "duplicate_enqueue" && out.Steps[3].Assessment == "single_delivery" &&
			before.Stored == after.Stored && before.Paused == 0 && after.Paused == 0 {
			out.Verification = "passed"
		}
	}
	out.ElapsedUS = time.Since(start).Microseconds()
	return out, nil
}

func archiveResult(assessment string, items ...evidence.Item) (rt.Result, error) {
	return rt.Result{Evidence: items, Payload: map[string]any{"assessment": assessment}, Metadata: map[string]any{"profile": "relayim_archive"}}, nil
}
func fact(id, source, content string) evidence.Item {
	return evidence.Item{ID: id, ResourceID: id, SourceName: source, Content: content}
}

func pauseSignals(d *ReplayData) (rt.Result, error) {
	values := []*float64{d.Route, d.Store, d.Worker}
	names := []string{"route_lag", "store_lag", "worker_up"}
	items := []evidence.Item{fact("batch", "mysql_ws", fmt.Sprintf("stored=%d · delivered_during_fault=%d", d.Stored, d.Paused))}
	for i, v := range values {
		if v != nil {
			items = append(items, fact(names[i], "prometheus", fmt.Sprintf("%s=%g", names[i], *v)))
		}
	}
	assessment := "insufficient_signals"
	if d.Route != nil && *d.Route > 0 && d.Store != nil && *d.Store == 0 && d.Worker != nil && *d.Worker == 0 {
		assessment = "route_backlog"
	}
	return archiveResult(assessment, items...)
}

// Recount the projected XADDs and WebSocket frames. The baseline was
// stripped by projectReplay. An extra frame alone cannot prove two enqueues.
func traceEvidence(d *ReplayData, role string) (rt.Result, error) {
	adds, frames, unique := 0, 0, 0
	var matches []evidence.Item
	consistent := len(d.Messages) == d.Stored && d.Stored > 0
	for i, m := range d.Messages {
		n := len(m.Frames)
		if n > 0 {
			unique++
		}
		adds += m.Adds
		frames += n
		if n == 0 || n != m.Adds {
			consistent = false
		}
		if n == 2 && m.Adds == 2 && m.SameEvent {
			matches = append(matches, fact(fmt.Sprintf("%s_msg_%02d", role, i+1), "redis_ws",
				fmt.Sprintf("MSG %02d · XADD=%d (Δ %d ms) · frames=%d (Δ %d ms) · same_event=true", i+1, m.Adds, m.AddGap, n, m.Frames[1]-m.Frames[0])))
		}
	}
	items := []evidence.Item{fact(role+"_totals", "redis_ws", fmt.Sprintf("unique=%d · XADD=%d · frames=%d · extra=%d · missing=%d", unique, adds, frames, frames-unique, d.Stored-unique))}
	assessment := "inconclusive"
	if consistent && unique == d.Stored && unique == d.Unique && d.Missing == 0 && frames-unique == d.Extra {
		switch {
		case frames == unique:
			assessment = "single_delivery"
		case len(matches) == frames-unique:
			assessment = "duplicate_enqueue"
		}
	}
	return archiveResult(assessment, append(items, matches...)...)
}

// Only expose the reviewed document facts, never a log line, message ID or path.
func experimentNote(path string) (rt.Result, error) {
	raw, err := readCaseFile(path)
	if err != nil || fmt.Sprintf("%x", sha256.Sum256(raw)) != noteHash {
		return archiveResult("note_unavailable", fact("note", "document", "reviewed note unavailable"))
	}
	return archiveResult("documented_replay", fact("note", "document", "relayim-live-experiment.md · MSG 01 · Kafka=1 · heartbeat expiry + rejoin"), fact("receipt", "document", "Redis Lua · deduplication TTL=7d"))
}

// Use the existing message-worker incident plan and the same Eino tool schemas,
// guard, runtime, execution budget and evidence aggregation as a chat turn.
// Each run gets private, immutable adapters bound to just one verified batch.
func (out *ArchiveAnalysis) check(ctx context.Context, d *ReplayData, note string, after bool) error {
	part := "before"
	if after {
		part = "after"
	}
	ctx, runSpan := observability.StartSpan(ctx, "replay."+part)
	defer runSpan.End()
	role, kind := "before", intent.IntentIncidentTriage
	if after {
		role, kind = "after", intent.IntentLogsQuery
	}
	adapters := map[string]*rt.Runtime{}
	for _, cfg := range []rt.Config{
		{ToolName: metrics.Name, SourceType: rt.SourceMetrics, Operation: func(context.Context, any) (rt.Result, error) { return pauseSignals(d) }},
		{ToolName: logs.Name, SourceType: rt.SourceLogs, Operation: func(context.Context, any) (rt.Result, error) { return traceEvidence(d, role) }},
		{ToolName: knowledge.Name, SourceType: rt.SourceKnowledge, Operation: func(_ context.Context, v any) (rt.Result, error) {
			if in, ok := v.(knowledge.Input); !ok || in.Query != archiveQuestion {
				return rt.Result{}, ErrTraceUnavailable
			}
			return experimentNote(note)
		}},
	} {
		runtime, err := rt.New(cfg)
		if err != nil {
			return err
		}
		adapters[cfg.ToolName] = runtime
	}
	tools, err := eino.BuildMockToolsWithConfig(eino.MockToolsConfig{DisableMocks: true, RuntimeOverrides: adapters})
	if err != nil {
		return err
	}
	runner := eino.NewDeterministicRunner(tools).WithExecutionBudget(control.DefaultConfig())
	result, err := runner.Run(ctx, eino.AgentInput{CurrentMessage: archiveQuestion, Intent: intent.IntentResult{Intent: kind, Service: "message-worker"},
		TimeContext: common.TimeRange{From: d.At.Format(time.RFC3339Nano), To: d.At.Add(time.Minute).Format(time.RFC3339Nano)}})
	if err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	want := []string{metrics.Name, logs.Name, knowledge.Name}
	if after {
		want = []string{logs.Name}
	}
	if len(result.ToolRuns) != len(want) || len(result.Conclusions) != len(want) || result.Metadata["stop_reason"] != "completed" {
		return errors.New("incomplete agent run")
	}
	out.Mode, _ = result.Metadata["agent_mode"].(string)
	for _, e := range result.Evidence {
		out.Evidence[e.ID] = e.Content
	}
	for i, run := range result.ToolRuns {
		c := result.Conclusions[i]
		if !run.Success || run.FallbackUsed || run.Tool != want[i] || len(c.EvidenceIDs) == 0 {
			return errors.New("unexpected archive tool result")
		}
		for _, id := range c.EvidenceIDs {
			if out.Evidence[id] == "" {
				return errors.New("unresolved citation")
			}
		}
		out.Steps = append(out.Steps, AnalysisStep{run.Tool, c.Text, c.EvidenceIDs})
	}
	return nil
}
