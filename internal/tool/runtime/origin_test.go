package runtime

import (
	"testing"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/evidence"
)

func TestObservationProvenance(t *testing.T) {
	for _, source := range []SourceType{SourceLogs, SourceMetrics, SourceAlerts, SourceTraces, SourceTopology, SourceKnowledge} {
		for _, mode := range []string{"mock", "prometheus", "mock_fallback"} {
			t.Run(string(source)+"/"+mode, func(t *testing.T) {
				item := map[string]any{"existing": "preserved"}
				result := finishSuccess(Config{SourceType: source}, time.Now(), Result{
					Metadata: map[string]any{"mode": mode},
					Evidence: []evidence.Item{{ID: "c1", Content: "sample", Metadata: item}, {ID: "c2", Content: "another"}},
				}, mode == "mock_fallback")
				if result.Error != nil || len(result.Evidence) != 2 {
					t.Fatal(result.Error)
				}
				for _, e := range result.Evidence {
					want := mode != "prometheus" && source != SourceKnowledge
					if (e.Metadata["data_status"] == "fallback") != want || (e.Metadata["evidence_origin"] == "fallback") != want {
						t.Errorf("%s metadata = %v", e.ID, e.Metadata)
					}
				}
				if len(item) != 1 || result.Evidence[0].Metadata["existing"] != "preserved" {
					t.Error("mutated or lost source metadata")
				}
			})
		}
	}
}
