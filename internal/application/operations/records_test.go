package operations

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/config"
	logs "github.com/jiawei-wang-dev/WatchOps-Lite/internal/retrieval/logs"
)

func TestInvestigationPersistenceAndOptimisticReview(t *testing.T) {
	dir := t.TempDir()
	store := NewRecordStore(dir)
	record, err := store.Create(Investigation{Conclusion: "original evidence conclusion"})
	if err != nil {
		t.Fatal(err)
	}
	// A new store represents a server restart.
	restarted := NewRecordStore(dir)
	loaded, err := restarted.Get(record.ID)
	if err != nil || loaded.Conclusion != record.Conclusion {
		t.Fatalf("%+v %v", loaded, err)
	}
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := restarted.Review(record.ID, 1, "reviewed", "人工确认")
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	successes, conflicts := 0, 0
	for err := range results {
		if err == nil {
			successes++
		} else if errors.Is(err, ErrRecordConflict) {
			conflicts++
		} else {
			t.Fatal(err)
		}
	}
	if successes != 1 || conflicts != 1 {
		t.Fatalf("success=%d conflict=%d", successes, conflicts)
	}
	loaded, _ = restarted.Get(record.ID)
	if loaded.Version != 2 || loaded.Conclusion != record.Conclusion || loaded.Notes != "人工确认" {
		t.Fatal(loaded)
	}
	if _, err := store.Get("../../config"); !errors.Is(err, ErrRecordNotFound) {
		t.Fatal(err)
	}
	if records, err := store.List(); err != nil || len(records) != 1 {
		t.Fatalf("%v %v", records, err)
	}
}
func TestLogWindowAndCoverage(t *testing.T) {
	now := time.Now().UTC()
	file := filepath.Join(t.TempDir(), "logs.json")
	s := &Service{targets: map[string]config.OperationsTarget{"relayim": {LogFile: file}}}
	if got := s.Logs(context.Background(), "relayim", now.Add(-time.Minute), now); got.Status != "unavailable" {
		t.Fatal(got)
	}
	bundle := LogBundle{CollectedAt: now, From: now.Add(-time.Hour), To: now, Entries: []logs.Event{
		{ID: "log-old", Timestamp: now.Add(-20 * time.Minute), Service: "kafka", Level: "info", Message: "old"},
		{ID: "log-match", Timestamp: now.Add(-20 * time.Second), Service: "kafka", Level: "warn", Message: "Route 心跳过期", Attributes: map[string]any{"event": "heartbeat_expired"}},
	}}
	write := func() {
		data, _ := json.Marshal(bundle)
		if err := os.WriteFile(file, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	write()
	got := s.Logs(context.Background(), "relayim", now.Add(-time.Minute), now)
	if got.Status != "ok" || len(got.Entries) != 1 || got.Entries[0].ID != "log-match" {
		t.Fatal(got)
	}
	bundle.CollectedAt = now.Add(-2 * time.Minute)
	write()
	if got := s.Logs(context.Background(), "relayim", now.Add(-time.Minute), now); got.Status != "stale" {
		t.Fatal(got)
	}
	bundle.CollectedAt = now
	bundle.Errors = []string{"kafka unavailable"}
	write()
	if got := s.Logs(context.Background(), "relayim", now.Add(-time.Minute), now); got.Status != "partial" {
		t.Fatal(got)
	}
}
func TestAnalyzeUsesRealLogEvidenceAndPreservesCitations(t *testing.T) {
	value := func(id string, v float64) Metric { return Metric{ID: id, Value: &v, Status: "ok"} }
	now := time.Now().UTC()
	snapshot := Snapshot{SystemID: "relayim", Service: "message-worker", From: now.Add(-time.Minute), To: now, Metrics: []Metric{
		value("route_lag", 12), value("store_lag", 0), value("worker_up", 0),
	}}
	record := Analyze(context.Background(), snapshot, LogResult{Status: "ok", Entries: []logs.Event{
		{ID: "log-expired", Timestamp: now.Add(-time.Second), Service: "kafka", Message: "Route 消费组心跳过期", Attributes: map[string]any{"event": "heartbeat_expired"}},
	}})
	if len(record.CitationIDs) != 4 || len(record.Evidence) != 4 {
		t.Fatalf("%+v", record)
	}
	ids := map[string]bool{}
	for _, e := range record.Evidence {
		ids[e.ID] = true
	}
	for _, id := range record.CitationIDs {
		if !ids[id] {
			t.Fatal("missing cited evidence", id)
		}
	}
}
func TestReplayValidation(t *testing.T) {
	for _, id := range []string{"../secret", "relayim-latest/../config", "not-a-report"} {
		if _, err := ReadExperiment(id); err == nil {
			t.Fatal("invalid report accepted", id)
		}
	}
	if _, _, err := ReportSnapshot("relayim-latest", "invalid"); err == nil {
		t.Fatal("invalid stage accepted")
	}
}

func TestArchivedReplayUsesFrozenSnapshotWithoutLiveCalls(t *testing.T) {
	// These tests are deliberately non-parallel: the report root is the server's working directory.
	cwd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	defer os.Chdir(cwd)
	if err := os.MkdirAll(reportDir, 0700); err != nil {
		t.Fatal(err)
	}
	from := time.Date(2026, 11, 16, 9, 0, 0, 0, time.UTC)
	value := 12.0
	snapshot := Snapshot{SystemID: "relayim", Service: "message-worker", From: from, To: from.Add(time.Minute),
		Metrics: []Metric{{ID: "route_lag", Value: &value, Status: "ok"}}}
	data, _ := json.Marshal(map[string]any{"fault_snapshot": map[string]any{"body": snapshot}})
	file := filepath.Join(reportDir, "relayim-fixture.json")
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	// There is no metrics store at all: replay must never issue a live request.
	s := &Service{records: NewRecordStore(filepath.Join(dir, "records"))}
	record, err := s.Investigate(context.Background(), InvestigationRequest{
		SystemID: "relayim", Service: "message-worker", ReportID: "relayim-fixture", Stage: "fault", Symptom: "replay"})
	if err != nil {
		t.Fatal(err)
	}
	if record.Source != "archived_experiment" || record.ReportSHA256 == "" ||
		!record.Request.From.Equal(from) || *record.Snapshot.Metrics[0].Value != 12 {
		t.Fatalf("%+v", record)
	}
	if _, err := s.Investigate(context.Background(), InvestigationRequest{
		SystemID: "other", Service: "message-worker", ReportID: "relayim-fixture", Stage: "fault", Symptom: "replay"}); err == nil {
		t.Fatal("accepted mismatched target")
	}
	reports, err := Experiments()
	if err != nil || len(reports) != 1 {
		t.Fatalf("%+v %v", reports, err)
	}
	if err := os.WriteFile(file, append(data, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
	changed, err := ReadExperiment("relayim-fixture")
	if err != nil || changed.SHA256 == record.ReportSHA256 {
		t.Fatal("digest failed to detect archive change", err)
	}
}
