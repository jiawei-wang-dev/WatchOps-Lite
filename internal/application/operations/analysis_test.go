package operations

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const notePath = "../../../docs/relayim-live-experiment.md"

func TestArchiveAgentChain(t *testing.T) {
	a, err := analyzeReplay(context.Background(), caseDir, notePath, nil, false)
	if err != nil {
		t.Fatal(err)
	}
	if a.Mode != "deterministic" || a.Source != "archive" || a.Verification != "passed" || len(a.Steps) != 4 {
		t.Fatalf("invalid result: %+v", a.Steps)
	}
	for i, want := range []string{"route_backlog", "duplicate_enqueue", "documented_replay", "single_delivery"} {
		s := a.Steps[i]
		if s.Assessment != want || len(s.Evidence) == 0 {
			t.Fatal(s)
		}
		for _, ref := range s.Evidence {
			if a.Evidence[ref] == "" {
				t.Fatal(ref)
			}
		}
	}
	if !strings.Contains(a.Evidence["before_msg_01"], "5763 ms") || !strings.Contains(a.Evidence["before_msg_01"], "5768 ms") || !strings.Contains(a.Evidence["after_totals"], "extra=0") {
		t.Fatal(a.Evidence)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := analyzeReplay(ctx, caseDir, notePath, nil, false); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
func TestArchiveAgentMissingOrChanged(t *testing.T) {
	dir := t.TempDir()
	snapshot, err := os.ReadFile("../../../web/replay.json")
	if err != nil {
		t.Fatal(err)
	}
	run := func(force bool) *ArchiveAnalysis {
		a, err := analyzeReplay(context.Background(), dir, "", snapshot, force)
		if err != nil {
			t.Fatal(err)
		}
		return a
	}
	if a := run(false); a.Source != "snapshot" || a.Steps[2].Assessment != "note_unavailable" || a.Verification != "passed" {
		t.Fatal(a.Steps)
	}
	raw, err := os.ReadFile(filepath.Join(caseDir, "relayim-before-fix-traced.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"relayim-before-fix-traced.json", "relayim-latest.json"} {
		if err := os.WriteFile(filepath.Join(dir, name), raw, 0600); err != nil {
			t.Fatal(err)
		}
		if a := run(false); a.Verification != "unavailable" || a.Source != "archive" || len(a.Steps) != 3 {
			t.Fatal(a.Steps)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "relayim-before-fix-traced.json"), []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := analyzeReplay(context.Background(), dir, "", snapshot, false); !errors.Is(err, ErrTraceUnavailable) {
		t.Fatal(err)
	}
	if run(true).Source != "snapshot" {
		t.Fatal("explicit snapshot ignored")
	}
	snapshot[0] ^= 1
	if _, err := analyzeReplay(context.Background(), dir, "", snapshot, true); !errors.Is(err, ErrTraceUnavailable) {
		t.Fatal(err)
	}
}
func TestArchiveAssessmentsDependOnEvidence(t *testing.T) {
	d := replayFrom(caseDir)[2].Data
	d.Worker = nil
	if r, _ := pauseSignals(d); r.Payload["assessment"] != "insufficient_signals" {
		t.Fatal("missing treated as zero")
	}
	d.Messages[0].Adds = 1
	if r, _ := traceEvidence(d, "before"); r.Payload["assessment"] != "inconclusive" {
		t.Fatal("extra frame alone")
	}
	d.Messages[0].Adds = 2
	d.Messages[0].SameEvent = false
	if r, _ := traceEvidence(d, "before"); r.Payload["assessment"] != "inconclusive" {
		t.Fatal("different events")
	}
	d.Messages[0].Frames = []int{0}
	d.Messages[0].Adds = 1
	d.Extra = 0
	if r, _ := traceEvidence(d, "before"); r.Payload["assessment"] != "single_delivery" {
		t.Fatal("role alone determined assessment")
	}
}

func TestTraceProjectionDoesNotAssumeOutcomeFromRole(t *testing.T) {
	for _, tc := range []struct {
		file, role string
		want       int
	}{{"before-fix-traced", "after", 1}, {"latest", "before", 0}} {
		b, err := os.ReadFile(filepath.Join(caseDir, "relayim-"+tc.file+".json"))
		if err != nil {
			t.Fatal(err)
		}
		d := projectReplay(b, tc.role)
		if d == nil || d.Extra != tc.want {
			t.Fatal("role substituted for counts")
		}
	}
}
