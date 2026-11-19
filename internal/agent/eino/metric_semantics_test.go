package eino

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/common"
)

func TestReplayRealRelayIMSemanticBadCases(t *testing.T) {
	data, err := os.ReadFile("../../../data/agent-runs/relayim-chat-semantic-review.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases struct {
		BadCases []struct{ Actual string } `json:"bad_cases"`
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases.BadCases) != 2 {
		t.Fatalf("semantic replay cases missing: %d", len(cases.BadCases))
	}
	for _, c := range cases.BadCases {
		o := AgentOutput{Conclusions: []Conclusion{{Text: c.Actual, EvidenceIDs: []string{"accepted", "store_lag"}}},
			Inferences: []Inference{{Text: c.Actual, EvidenceIDs: []string{"store_lag"}}},
			Evidence: []common.EvidenceItem{
				{ID: "accepted", SourceName: "relayim-prometheus", Content: "accepted = 0", Metadata: map[string]any{"metric_name": "accepted"}},
				{ID: "store_lag", SourceName: "relayim-prometheus", Content: "store_lag = 0", Metadata: map[string]any{"metric_name": "store_lag"}},
			}}
		constrainRelayIMMetricClaims(&o)
		if o.Conclusions[0].Text == c.Actual || !strings.Contains(o.Conclusions[0].Text, "采样估算") || !strings.Contains(o.Inferences[0].Text, "不证明") {
			t.Fatal(o)
		}
	}
}

func TestMetricSemanticsLeavesOtherSourcesAndNoCitationAlone(t *testing.T) {
	o := AgentOutput{Conclusions: []Conclusion{{Text: "untouched", EvidenceIDs: []string{"store_lag"}}},
		Evidence: []common.EvidenceItem{{ID: "store_lag", SourceName: "other", Metadata: map[string]any{"metric_name": "store_lag"}}}}
	constrainRelayIMMetricClaims(&o)
	if o.Conclusions[0].Text != "untouched" || len(o.Limitations) != 0 {
		t.Fatal(o)
	}
}
