package eino

import (
	"context"
	"fmt"
	"strings"
	"time"

	einotool "github.com/cloudwego/eino/components/tool"
	toolutils "github.com/cloudwego/eino/components/tool/utils"
	toolruntime "github.com/jiawei-wang-dev/WatchOps-Lite/internal/tool/runtime"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/alerts"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/common"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/knowledge"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/logs"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/metrics"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/topology"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/traces"
)

type MockToolsConfig struct {
	// Live profiles replace data adapters while retaining tool schemas and guards.
	RuntimeOverrides      map[string]*toolruntime.Runtime
	DisableMocks          bool
	LogsTimeout           time.Duration
	LogsBackend           string
	LogsIndex             string
	LogsDefaultLimit      int
	LogsFallbackToMock    bool
	LogsSearcher          logs.Searcher
	MetricsBackend        string
	MetricsBaseURL        string
	MetricsProvider       string
	MetricsFallbackToMock bool
	MetricsTimeout        time.Duration
	MetricsSearcher       metrics.Searcher
	AlertsBackend         string
	AlertsBaseURL         string
	AlertsFallbackToMock  bool
	AlertsTimeout         time.Duration
	AlertsStore           alerts.Store
	TopologyTimeout       time.Duration
	TracesBackend         string
	TracesBaseURL         string
	TracesDefaultService  string
	TracesDefaultLimit    int
	TracesFallbackToMock  bool
	TracesTimeout         time.Duration
	TracesSearcher        traces.Searcher
	KnowledgeTimeout      time.Duration
	KnowledgeSearcher     knowledge.Searcher
}

func BuildMockTools() ([]einotool.InvokableTool, error) {
	return BuildMockToolsWithConfig(MockToolsConfig{})
}

func BuildMockToolsWithConfig(config MockToolsConfig) ([]einotool.InvokableTool, error) {
	logsRuntime, err := defaultToolRuntime(config, logs.Name, logs.NewMockTool(config.LogsTimeout).Runtime())
	if err != nil {
		return nil, err
	}
	if strings.EqualFold(config.LogsBackend, "elasticsearch") {
		logsRuntime = logs.NewSearchTool(config.LogsSearcher, logs.SearchToolConfig{
			Backend:        config.LogsBackend,
			Index:          config.LogsIndex,
			DefaultLimit:   config.LogsDefaultLimit,
			FallbackToMock: config.LogsFallbackToMock && !config.DisableMocks,
			Timeout:        config.LogsTimeout,
		}).Runtime()
	}
	if override := config.RuntimeOverrides[logs.Name]; override != nil {
		logsRuntime = override
	}
	logsDescription := "Query service logs for reliability evidence within a bounded time range."
	if config.RuntimeOverrides[logs.Name] != nil {
		logsDescription = "Read real projected RelayIM message-delivery dependency logs, including Kafka consumer heartbeats and rebalance events. Use service message-worker and the user's exact time_range. Lifecycle events may be info or warn, not error; omit level unless the user explicitly requests one. Keywords filter safe event names and messages."
	}
	logsTool, err := toolutils.InferTool(
		logs.Name,
		logsDescription,
		runtimeExecutor[logs.Input](logsRuntime),
	)
	if err != nil {
		return nil, fmt.Errorf("build %s tool: %w", logs.Name, err)
	}

	metricsRuntime, err := defaultToolRuntime(config, metrics.Name, metrics.NewMockTool(config.MetricsTimeout).Runtime())
	if err != nil {
		return nil, err
	}
	if strings.EqualFold(config.MetricsBackend, "prometheus") {
		metricsRuntime = metrics.NewSearchTool(config.MetricsSearcher, metrics.SearchToolConfig{
			Backend:        config.MetricsBackend,
			BaseURL:        config.MetricsBaseURL,
			Provider:       config.MetricsProvider,
			FallbackToMock: config.MetricsFallbackToMock && !config.DisableMocks,
			Timeout:        config.MetricsTimeout,
		}).Runtime()
	}
	if override := config.RuntimeOverrides[metrics.Name]; override != nil {
		metricsRuntime = override
	}
	metricsDescription := "Query service metrics for latency, error-rate, or symptom evidence."
	if config.RuntimeOverrides[metrics.Name] != nil {
		metricsDescription = "Read RelayIM's fixed message-delivery metric bundle from Prometheus. Use service message-worker, metric_name message_delivery, and the user's exact time_range. Returned signals include accepted, stored, route_lag, store_lag, worker_up, pending, connections, publish_p95, publish_errors, queue_full. No arbitrary PromQL."
	}
	metricsTool, err := toolutils.InferTool(
		metrics.Name,
		metricsDescription,
		runtimeExecutor[metrics.Input](metricsRuntime),
	)
	if err != nil {
		return nil, fmt.Errorf("build %s tool: %w", metrics.Name, err)
	}

	alertsRuntime, err := defaultToolRuntime(config, alerts.Name, alerts.NewMockTool(config.AlertsTimeout).Runtime())
	if err != nil {
		return nil, err
	}
	alertsBackend := config.AlertsBackend
	if alertsBackend == "" {
		alertsBackend = config.MetricsBackend
	}
	alertsFallbackToMock := config.AlertsFallbackToMock
	if !alertsFallbackToMock {
		alertsFallbackToMock = config.MetricsFallbackToMock
	}
	if strings.EqualFold(alertsBackend, "prometheus") {
		alertsRuntime = alerts.NewSearchTool(config.AlertsStore, alerts.SearchToolConfig{
			Backend:        alertsBackend,
			BaseURL:        config.AlertsBaseURL,
			FallbackToMock: alertsFallbackToMock && !config.DisableMocks,
			Timeout:        config.AlertsTimeout,
		}).Runtime()
	}
	if override := config.RuntimeOverrides[alerts.Name]; override != nil {
		alertsRuntime = override
	}
	alertsTool, err := toolutils.InferTool(
		alerts.Name,
		"Query active or recent alert signals for a service.",
		runtimeExecutor[alerts.Input](alertsRuntime),
	)
	if err != nil {
		return nil, fmt.Errorf("build %s tool: %w", alerts.Name, err)
	}

	tracesRuntime, err := defaultToolRuntime(config, traces.Name, traces.NewMockTool(config.TracesTimeout).Runtime())
	if err != nil {
		return nil, err
	}
	if strings.EqualFold(config.TracesBackend, "jaeger") {
		tracesRuntime = traces.NewSearchTool(config.TracesSearcher, traces.SearchToolConfig{
			Backend:        config.TracesBackend,
			BaseURL:        config.TracesBaseURL,
			DefaultService: config.TracesDefaultService,
			DefaultLimit:   config.TracesDefaultLimit,
			FallbackToMock: config.TracesFallbackToMock && !config.DisableMocks,
			Timeout:        config.TracesTimeout,
		}).Runtime()
	}
	if override := config.RuntimeOverrides[traces.Name]; override != nil {
		tracesRuntime = override
	}
	tracesTool, err := toolutils.InferTool(
		traces.Name,
		"Query distributed traces for slow spans and request-path evidence.",
		runtimeExecutor[traces.Input](tracesRuntime),
	)
	if err != nil {
		return nil, fmt.Errorf("build %s tool: %w", traces.Name, err)
	}

	knowledgeRuntime, err := defaultToolRuntime(config, knowledge.Name, knowledge.NewMockTool(config.KnowledgeTimeout).Runtime())
	if err != nil {
		return nil, err
	}
	if config.KnowledgeSearcher != nil {
		knowledgeRuntime = knowledge.NewSearchTool(
			config.KnowledgeSearcher,
			config.KnowledgeTimeout,
		).Runtime()
		if config.DisableMocks {
			knowledgeRuntime = knowledge.NewSearchToolWithoutFallback(config.KnowledgeSearcher, config.KnowledgeTimeout).Runtime()
		}
	}
	if override := config.RuntimeOverrides[knowledge.Name]; override != nil {
		knowledgeRuntime = override
	}
	knowledgeTool, err := toolutils.InferTool(
		knowledge.Name,
		"Search operational knowledge and runbooks for relevant evidence.",
		runtimeExecutor[knowledge.Input](knowledgeRuntime),
	)
	if err != nil {
		return nil, fmt.Errorf("build %s tool: %w", knowledge.Name, err)
	}

	topologyRuntime, err := defaultToolRuntime(config, topology.Name, topology.NewMockTool(config.TopologyTimeout).Runtime())
	if err != nil {
		return nil, err
	}
	if override := config.RuntimeOverrides[topology.Name]; override != nil {
		topologyRuntime = override
	}
	topologyTool, err := toolutils.InferTool(
		topology.Name,
		"Get service dependency topology context for an on-call investigation.",
		runtimeExecutor[topology.Input](topologyRuntime),
	)
	if err != nil {
		return nil, fmt.Errorf("build %s tool: %w", topology.Name, err)
	}

	return []einotool.InvokableTool{
		logsTool,
		metricsTool,
		alertsTool,
		tracesTool,
		knowledgeTool,
		topologyTool,
	}, nil
}

func defaultToolRuntime(config MockToolsConfig, name string, mock *toolruntime.Runtime) (*toolruntime.Runtime, error) {
	if !config.DisableMocks {
		return mock, nil
	}
	runtime, err := toolruntime.New(toolruntime.Config{ToolName: name, SourceType: mock.SourceType(), Operation: func(context.Context, any) (toolruntime.Result, error) {
		return toolruntime.Result{}, toolruntime.NewToolError(toolruntime.ErrorCodeDependencyUnavailable, name,
			"This tool has no real backend in the active profile; mock fallback is disabled", false, nil)
	}})
	if err != nil {
		return nil, fmt.Errorf("build disabled %s runtime: %w", name, err)
	}
	return runtime, nil
}

func runtimeExecutor[Input any](
	toolRuntime *toolruntime.Runtime,
) func(context.Context, Input) (common.ToolResult, error) {
	return func(ctx context.Context, input Input) (common.ToolResult, error) {
		return common.ExecuteRuntime(ctx, toolRuntime, input)
	}
}
