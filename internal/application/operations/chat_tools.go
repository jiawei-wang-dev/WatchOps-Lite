package operations

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/evidence"
	toolruntime "github.com/jiawei-wang-dev/WatchOps-Lite/internal/tool/runtime"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/common"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/logs"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/metrics"
)

// ChatRuntimes adapt the same read-only data used by the operations workspace.
// No mock or archived-report fallback is configured on these runtimes.
func (s *Service) ChatRuntimes() (map[string]*toolruntime.Runtime, error) {
	result := map[string]*toolruntime.Runtime{}
	for name, op := range map[string]toolruntime.Operation{metrics.Name: s.chatMetrics, logs.Name: s.chatLogs} {
		source := toolruntime.SourceMetrics
		if name == logs.Name {
			source = toolruntime.SourceLogs
		}
		runtime, err := toolruntime.New(toolruntime.Config{ToolName: name, SourceType: source,
			Timeout: 5 * time.Second, Operation: op})
		if err != nil {
			return nil, fmt.Errorf("build live %s runtime: %w", name, err)
		}
		result[name] = runtime
	}
	return result, nil
}

func chatWindow(service string, tr common.TimeRange) (time.Time, time.Time, error) {
	if service != "message-worker" {
		return time.Time{}, time.Time{}, fmt.Errorf("RelayIM live tools only allow service message-worker")
	}
	from, err := time.Parse(time.RFC3339Nano, tr.From)
	to, other := time.Parse(time.RFC3339Nano, tr.To)
	if err != nil || other != nil || !to.After(from) || to.Sub(from) > time.Hour || to.After(time.Now().Add(time.Minute)) {
		return from, to, fmt.Errorf("an ordered window of at most one hour is required")
	}
	return from, to, nil
}

func (s *Service) chatMetrics(ctx context.Context, value any) (toolruntime.Result, error) {
	input, ok := value.(metrics.Input)
	if !ok {
		return toolruntime.Result{}, common.InvalidArgument(metrics.Name, "invalid metrics input", nil)
	}
	from, to, err := chatWindow(input.Service, input.TimeRange)
	if err != nil {
		return toolruntime.Result{}, common.InvalidArgument(metrics.Name, err.Error(), nil)
	}
	snapshot, err := s.Snapshot(ctx, "relayim", input.Service, from, to)
	if err != nil {
		return toolruntime.Result{}, err
	}
	items := []evidence.Item{}
	warnings := []toolruntime.Warning{}
	for _, m := range snapshot.Metrics {
		if m.Status != "ok" || m.Value == nil {
			warnings = append(warnings, toolruntime.Warning{Code: "METRIC_" + strings.ToUpper(m.Status), Message: m.ID + ": " + m.Status})
			continue
		}
		items = append(items, evidence.Item{ID: m.ID, Type: evidence.TypeMetricSample, Source: evidence.SourceMetrics,
			SourceName: "relayim-prometheus", ResourceID: m.ID, Content: fmt.Sprintf("%s = %g", m.ID, *m.Value),
			TimeRange: &evidence.TimeRange{From: input.TimeRange.From, To: input.TimeRange.To},
			Metadata:  map[string]any{"system_id": "relayim", "service": input.Service, "metric_name": m.ID, "value": *m.Value, "query": m.Query, "timestamp": to.Format(time.RFC3339Nano)}})
	}
	if len(items) == 0 {
		return toolruntime.Result{}, toolruntime.NewToolError(toolruntime.ErrorCodeDependencyUnavailable, metrics.Name, "No valid RelayIM metric samples were returned", false, nil)
	}
	assessment, ids := Diagnose(snapshot)
	warnings = append(warnings, toolruntime.Warning{Code: "METRIC_SEMANTICS", Message: "accepted/stored 是窗口 increase 采样估算，0 不能证明窗口外无消息；store_lag=0 仅表示终点无积压，不证明入库或送达。业务结果必须按 message_id 核验。"})
	return toolruntime.Result{Evidence: items, Warnings: warnings,
		Payload:  map[string]any{"snapshot": snapshot, "assessment": assessment, "assessment_evidence_ids": ids},
		Metadata: map[string]any{"mode": "prometheus", "profile": "relayim_live", "system_id": "relayim", "fallback_used": false}}, nil
}

func (s *Service) chatLogs(ctx context.Context, value any) (toolruntime.Result, error) {
	input, ok := value.(logs.Input)
	if !ok {
		return toolruntime.Result{}, common.InvalidArgument(logs.Name, "invalid log input", nil)
	}
	from, to, err := chatWindow(input.Service, input.TimeRange)
	if err != nil {
		return toolruntime.Result{}, common.InvalidArgument(logs.Name, err.Error(), nil)
	}
	level := strings.ToLower(input.Level)
	if level != "" && level != "debug" && level != "info" && level != "warn" && level != "error" {
		return toolruntime.Result{}, common.InvalidArgument(logs.Name, "invalid log level", nil)
	}
	result := s.Logs(ctx, "relayim", from, to)
	if result.Status == "unavailable" || result.Status == "stale" {
		return toolruntime.Result{}, toolruntime.NewToolError(toolruntime.ErrorCodeDependencyUnavailable, logs.Name, result.Message, false, nil)
	}
	items := []evidence.Item{}
	for _, entry := range result.Entries {
		if level != "" && entry.Level != level {
			continue
		}
		// The corpus contains projected safe events. Match only these fields, not raw lines.
		haystack := strings.ToLower(entry.Service + " " + entry.Message + " " + fmt.Sprint(entry.Attributes["event"]))
		match := len(input.Keywords) == 0
		for _, word := range input.Keywords {
			if strings.TrimSpace(word) != "" && strings.Contains(haystack, strings.ToLower(word)) {
				match = true
			}
		}
		if !match {
			continue
		}
		items = append(items, evidence.Item{ID: entry.ID, Type: evidence.TypeLogEvent, Source: evidence.SourceLogs,
			SourceName: "relayim-docker-log-collector", ResourceID: entry.ID, Content: entry.Message,
			TimeRange: &evidence.TimeRange{From: input.TimeRange.From, To: input.TimeRange.To},
			Metadata:  map[string]any{"log_id": entry.ID, "timestamp": entry.Timestamp.Format(time.RFC3339Nano), "service": entry.Service, "system_id": "relayim", "event": entry.Attributes["event"], "level": entry.Level}})
	}
	warnings := []toolruntime.Warning{}
	if result.Status != "ok" {
		warnings = append(warnings, toolruntime.Warning{Code: "LOG_" + strings.ToUpper(result.Status), Message: result.Message})
	}
	return toolruntime.Result{Evidence: items, Warnings: warnings, Payload: map[string]any{"matched_entries": len(items)},
		Metadata: map[string]any{"mode": "local_log_archive", "profile": "relayim_live", "coverage_status": result.Status, "collected_at": result.CollectedAt, "fallback_used": false,
			"scope": "RelayIM message delivery dependencies including Kafka; not only Worker process logs"}}, nil
}
