package eino

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/agent/control"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/intent"
	toolruntime "github.com/jiawei-wang-dev/WatchOps-Lite/internal/tool/runtime"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/common"
)

func TestDisabledMocksCannotReturnDemoEvidence(t *testing.T) {
	tools, err := BuildMockToolsWithConfig(MockToolsConfig{DisableMocks: true})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	from := now.Add(-time.Minute).Format(time.RFC3339)
	to := now.Format(time.RFC3339)
	for _, tool := range tools {
		info, err := tool.Info(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		args := map[string]any{"service": "message-worker", "query": "runbook", "top_k": 3, "metric_name": "route_lag", "window": "5m", "depth": 1, "time_range": map[string]string{"from": from, "to": to}}
		data, err := json.Marshal(args)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := tool.InvokableRun(context.Background(), string(data))
		if err != nil {
			var toolError *common.ToolError
			if !errors.As(err, &toolError) || toolError.Code != toolruntime.ErrorCodeDependencyUnavailable {
				t.Fatalf("%s did not reach the disabled backend: %v", info.Name, err)
			}
			continue
		}
		var result common.ToolResult
		if err := json.Unmarshal([]byte(raw), &result); err != nil {
			t.Fatalf("%s returned invalid tool JSON: %v", info.Name, err)
		}
		if result.Success || len(result.Evidence) > 0 || result.Error == nil || result.Error.Code != toolruntime.ErrorCodeDependencyUnavailable {
			t.Fatalf("%s returned demo data: %s", info.Name, raw)
		}
	}
}

func TestLiveDeterministicPlanKeepsBudgetAndNoTimeoutInference(t *testing.T) {
	tools, err := BuildMockToolsWithConfig(MockToolsConfig{DisableMocks: true})
	if err != nil {
		t.Fatal(err)
	}
	limits := control.DefaultConfig()
	limits.MaxToolCalls = 1
	r := NewDeterministicRunner(tools).WithExecutionBudget(limits)
	now := time.Now().UTC()
	out, err := r.Run(context.Background(), AgentInput{CurrentMessage: "排查 message-worker 消息投递异常", Intent: intent.IntentResult{Intent: intent.IntentIncidentTriage, Service: "message-worker"}, TimeContext: common.TimeRange{From: now.Add(-time.Minute).Format(time.RFC3339), To: now.Format(time.RFC3339)}})
	if err != nil || len(out.ToolRuns) != 1 || out.Metadata["stop_reason"] != "tool_budget_exceeded" || len(out.Inferences) != 0 {
		t.Fatalf("%+v %v", out, err)
	}
}
