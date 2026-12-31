package handler

import (
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/multiagent"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/common"
	"testing"
)

func TestObservationBoundary(t *testing.T) {
	sample := common.EvidenceItem{ID: "fake", SourceType: "metrics", Metadata: map[string]any{"mode": "mock"}}
	guide := common.EvidenceItem{ID: "guide", SourceType: "knowledge"}
	items := []common.EvidenceItem{sample, guide}
	refs := adaptEvidenceReferences(items, "zh")
	for _, r := range refs {
		if r.CanConfirmCurrentFact || r.SupportsRootCause {
			t.Errorf("context used as fact: %s", r.ID)
		}
	}
	if agentEvidenceCompleteness(items, nil) != "empty" {
		t.Error("a guide is not an observation")
	}
	root := adjustAgentRootCause(multiagent.RootCauseAssessment{Status: "confirmed", Confidence: "high", Conclusion: "hypothesis"}, items, "zh")
	if root.Status != "insufficient_evidence" || root.Confidence != "low" {
		t.Errorf("context-only root = %+v", root)
	}
	items = append(items, common.EvidenceItem{ID: "measured", SourceType: "logs"})
	if agentEvidenceCompleteness(items, nil) != "partial" {
		t.Error("log alone is partial")
	}
	items = append(items, common.EvidenceItem{ID: "measured2", SourceType: "traces"})
	if agentEvidenceCompleteness(items, nil) != "complete" {
		t.Error("measured logs and traces lost")
	}
}
