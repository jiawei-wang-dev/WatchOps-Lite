package httptransport

import (
	"bytes"
	"net/http"

	"github.com/gin-gonic/gin"
	resources "github.com/jiawei-wang-dev/WatchOps-Lite"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/eval/harness"
)

type example struct {
	ID       string                    `json:"id"`
	Project  string                    `json:"project"`
	Question string                    `json:"question"`
	Required []string                  `json:"required"`
	Guides   []harness.EvidenceFixture `json:"guides"`
}

func registerCatalog(api *gin.RouterGroup) {
	data, err := resources.Console.ReadFile("testdata/oncall_eval_scenarios.json")
	dataset, loadErr := harness.LoadDataset(bytes.NewReader(data))
	selected := map[string]harness.Scenario{}
	var catalog []example
	for _, s := range dataset.Scenarios {
		switch s.CaseID {
		case "payment-dependency-latency", "database-connection-errors", "metrics-abnormal-logs-normal":
			selected[s.CaseID] = s
			catalog = append(catalog, example{s.CaseID, s.ExpectedSlots["service"], s.Input, s.RequiredTools, s.Fixtures["search_knowledge"]})
		}
	}
	guides := map[string]string{}
	for _, file := range []string{"docs/runbooks/relayim/routing-replay.md", "docs/runbooks/relayim/message-delivery.md", "demo/knowledge/checkout_runbook.md", "demo/knowledge/checkout_runbook_zh.md"} {
		if text, readErr := resources.Console.ReadFile(file); readErr == nil {
			guides[file] = string(text)
		}
	}
	api.GET("/catalog", func(c *gin.Context) {
		if err != nil || loadErr != nil || len(catalog) != 3 {
			c.JSON(503, gin.H{"error": "catalog_unavailable"})
			return
		}
		c.JSON(200, gin.H{"examples": catalog, "documents": guides})
	})
	api.POST("/catalog/:id/run", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		scenario, ok := selected[c.Param("id")]
		if !ok {
			c.Status(http.StatusNotFound)
			return
		}
		if c.Request.ContentLength != 0 || c.Request.URL.RawQuery != "" {
			c.Status(http.StatusBadRequest)
			return
		}
		result, err := harness.RunConsoleScenario(c.Request.Context(), dataset, scenario)
		if err != nil {
			c.JSON(503, gin.H{"error": "scenario_unavailable"})
			return
		}
		c.JSON(200, result)
	})
}
