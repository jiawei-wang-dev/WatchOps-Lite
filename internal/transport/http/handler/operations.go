package handler

import (
	"encoding/json"
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/operations"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/evidence"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/evidence/processor"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/observability"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/transport/http/dto"
	"net/http"
	"os"
	"time"
)

func OperationsExperiment(c *gin.Context) {
	data, err := os.ReadFile("data/experiments/relayim-latest.json")
	if err != nil || !json.Valid(data) {
		c.JSON(404, gin.H{"error": "no experiment report"})
		return
	}
	c.Data(200, "application/json", data)
}

func Operations(service *operations.Service, diagnosis bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		from, err := time.Parse(time.RFC3339, c.Query("from"))
		to, errTo := time.Parse(time.RFC3339, c.Query("to"))
		if err != nil || errTo != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "from/to must be RFC3339"})
			return
		}
		snapshot, err := service.Snapshot(c.Request.Context(), c.Param("system"), c.Query("service"), from, to)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
			return
		}
		if !diagnosis {
			c.JSON(http.StatusOK, snapshot)
			return
		}
		conclusion, ids := operations.Diagnose(snapshot)
		evidenceItems := []evidence.Item{}
		limitations := []dto.LimitationItem{{Code: "METRICS_ONLY", Message: "确定性只读指标诊断。没有查询业务日志或 Trace，客户端投递结果需要实验报告核对。"}}
		runs := []dto.ToolRunDTO{}
		for _, m := range snapshot.Metrics {
			if m.Status == "ok" {
				evidenceItems = append(evidenceItems, evidence.Item{ID: m.ID, Type: evidence.TypeMetricSample, Source: evidence.SourceMetrics, SourceName: "relayim-prometheus", ResourceID: m.ID, Content: fmt.Sprintf("%s = %g", m.ID, *m.Value), TimeRange: &evidence.TimeRange{From: from.Format(time.RFC3339), To: to.Format(time.RFC3339)}, Metadata: map[string]any{"metric_name": m.ID, "timestamp": snapshot.To.Format(time.RFC3339), "value": *m.Value, "query": m.Query, "system_id": snapshot.SystemID, "observed_at": snapshot.To}})
			} else {
				limitations = append(limitations, dto.LimitationItem{Code: m.Status, Message: m.ID + ": " + m.Error})
			}
			run := dto.ToolRunDTO{Tool: "query_metrics", Success: m.Status == "ok", DataStatus: m.Status, NormalizedArgs: m.Query, Service: snapshot.Service, ExecutionStatus: m.Status}
			if run.Success {
				run.EvidenceCount = 1
				run.EvidenceIDs = []string{m.ID}
			}
			runs = append(runs, run)
		}
		processed := processor.NewDefault().Process(c.Request.Context(), evidenceItems)
		items := []dto.EvidenceItemDTO{}
		for _, item := range processed.Items {
			items = append(items, dto.EvidenceItemDTO{ID: item.ID, SourceType: string(item.Source), SourceName: item.SourceName, Content: item.Content, Metadata: item.Metadata})
		}
		c.JSON(http.StatusOK, dto.ChatResponse{RequestID: c.Writer.Header().Get("X-Request-ID"), TraceID: observability.TraceID(c.Request.Context()), SessionID: "relayim-operations", Answer: dto.Answer{Conclusion: []dto.ConclusionItem{{Text: conclusion, EvidenceIDs: ids}}, Evidence: items, Limitations: limitations}, ToolRuns: runs, Metadata: map[string]any{"mode": "deterministic_metrics", "system_id": snapshot.SystemID, "service": snapshot.Service, "time_context": dto.TimeContext{From: from.Format(time.RFC3339), To: to.Format(time.RFC3339)}, "external_llm_calls": 0}})
	}
}
