package operations

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

const caseDir = "../../../data/experiments"

func TestReplayCase(t *testing.T) {
	runs := replayFrom(caseDir)
	for _, r := range runs {
		if r.State != "ok" || r.Data == nil || r.Data.Stored != 12 || r.Data.Paused != 0 {
			t.Fatalf("%s: %s", r.Role, r.State)
		}
	}
	if runs[0].Data.Messages != nil || runs[1].Data.Messages != nil || runs[1].Data.Seconds != 8.13 {
		t.Fatal("invented early detail")
	}
	m := runs[2].Data.Messages[0]
	if m.Adds != 2 || !m.SameEvent || m.AddGap != 5768 || len(m.Frames) != 2 || m.Frames[1] != 5763 || runs[3].Data.Extra != 0 {
		t.Fatal("trace mismatch")
	}
	raw, _ := json.Marshal(runs)
	fallback, err := os.ReadFile("../../../web/replay.json")
	if err != nil || !bytes.Equal(raw, bytes.TrimSpace(fallback)) {
		t.Fatal("offline projection drift")
	}
	for _, bad := range []string{"message_id", "event_id", "stream", "query", "token", "session", "trace_id", "payload", "sha256"} {
		if bytes.Contains(raw, []byte(bad)) {
			t.Fatalf("unexpected field %s", bad)
		}
	}
}
func TestReplayRejectsChangedOrSameBatch(t *testing.T) {
	dir := t.TempDir()
	raw, err := os.ReadFile(filepath.Join(caseDir, "relayim-before-fix-traced.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{"relayim-before-fix-traced.json", "relayim-latest.json"} {
		if err := os.WriteFile(filepath.Join(dir, file), raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(filepath.Join(dir, "relayim-latest.json"), filepath.Join(dir, "relayim-attempt-1.json")); err != nil {
		t.Fatal(err)
	}
	runs := replayFrom(dir)
	for i, state := range []string{"invalid", "missing", "ok", "changed"} {
		if runs[i].State != state || (state != "ok" && runs[i].Data != nil) {
			t.Fatalf("%d: %s", i, runs[i].State)
		}
	}
}
func TestRejectPartialReplay(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join(caseDir, "relayim-before-fix-traced.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"delivered_during_fault", "duplicates", "missing", "message_ids", "received_message_ids", "stream_commands", "received_frames", "event_id", "fault_snapshot"} {
		broken := bytes.ReplaceAll(raw, []byte(`"`+field+`"`), []byte(`"absent"`))
		if projectReplay(broken, "before") != nil {
			t.Errorf("accepted missing %s", field)
		}
	}
}
func BenchmarkArchiveResponse(b *testing.B) {
	// The two builders run from the same repository root and serialize to JSON.
	old, err := os.Getwd()
	if err != nil {
		b.Fatal(err)
	}
	if err := os.Chdir("../../.."); err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() {
		if err := os.Chdir(old); err != nil {
			b.Error(err)
		}
	})
	for _, name := range []string{"reports", "replay"} {
		b.Run(name, func(b *testing.B) {
			b.ReportAllocs()
			for i := 0; i < b.N; i++ {
				var payload any
				if name == "reports" {
					all, err := Experiments()
					if err != nil || len(all) < 4 {
						b.Fatal("missing reports")
					}
					payload = all
				} else {
					runs := Replay()
					if runs[2].Data == nil || runs[3].Data == nil {
						b.Fatal("missing traces")
					}
					payload = runs
				}
				data, err := json.Marshal(payload)
				if err != nil {
					b.Fatal(err)
				}
				if i == 0 {
					b.ReportMetric(float64(len(data)), "wire-B/op")
				}
			}
		})
	}
}
