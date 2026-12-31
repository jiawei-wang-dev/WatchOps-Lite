package operations

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	metrics "github.com/jiawei-wang-dev/WatchOps-Lite/internal/retrieval/metrics"
)

func TestReviewRejectsMisplacedRecord(t *testing.T) {
	dir := t.TempDir()
	store := NewRecordStore(dir)
	a, err := store.Create(Investigation{})
	if err != nil {
		t.Fatal(err)
	}
	b, err := store.Create(Investigation{})
	if err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(dir, b.ID+".json")
	original, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, a.ID+".json"), original, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = store.Get(a.ID); err == nil {
		t.Error("accepted mismatched ID")
	}
	if _, err = store.Review(a.ID, 1, "closed", "wrong file"); err == nil {
		t.Error("review accepted mismatched ID")
	}
	if got, err := os.ReadFile(dest); err != nil || !bytes.Equal(original, got) {
		t.Fatal("unrelated investigation changed", err)
	}
}

func TestConcurrentReviewSameVersion(t *testing.T) {
	store := NewRecordStore(t.TempDir())
	record, err := store.Create(Investigation{})
	if err != nil {
		t.Fatal(err)
	}
	results := make(chan error, 2)
	for _, notes := range []string{"first", "second"} {
		go func(notes string) { _, err := store.Review(record.ID, 1, "reviewed", notes); results <- err }(notes)
	}
	a, b := <-results, <-results
	if !(a == nil && errors.Is(b, ErrRecordConflict) || b == nil && errors.Is(a, ErrRecordConflict)) {
		t.Fatal(a, b)
	}
}

type aggregateStore struct{ cancel context.CancelFunc }

func (s aggregateStore) Query(context.Context, string, time.Time) ([]metrics.Sample, error) {
	if s.cancel != nil {
		s.cancel()
	}
	return []metrics.Sample{{Value: 0}, {Value: 1}}, nil
}

func TestSnapshotAggregateContract(t *testing.T) {
	now := time.Now()
	s := Service{stores: map[string]metrics.Store{"relayim": aggregateStore{}}}
	for d, window := range map[time.Duration]string{time.Minute: "[60s]", time.Hour: "[3600s]", 1500 * time.Millisecond: "[2s]", time.Millisecond: "[1s]"} {
		snapshot, err := s.Snapshot(context.Background(), "relayim", "message-worker", now.Add(-d), now)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(snapshot.Metrics[0].Query, window) {
			t.Error("wrong window", snapshot.Metrics[0].Query, window)
		}
		for _, m := range snapshot.Metrics {
			if m.Value != nil || m.Status != "error" || m.Error == "" {
				t.Error("ambiguous aggregate used", m.ID)
				break
			}
		}
		if _, ids := Diagnose(snapshot); len(ids) != 0 {
			t.Error("ambiguous evidence cited", ids)
		}
	}
}

func TestInvestigateNoWrite(t *testing.T) {
	for _, mode := range []string{"before", "during", "blank"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			now := time.Now()
			req := InvestigationRequest{SystemID: "relayim", Service: "message-worker", Symptom: "lag", From: now.Add(-time.Minute), To: now}
			s := Service{stores: map[string]metrics.Store{"relayim": fakeStore{}}, records: NewRecordStore(t.TempDir())}
			switch mode {
			case "before":
				cancel()
			case "during":
				s.stores["relayim"] = aggregateStore{cancel}
			case "blank":
				req.Symptom = " \t\n"
			}
			if _, err := s.Investigate(ctx, req); err == nil || (mode != "blank" && !errors.Is(err, context.Canceled)) {
				t.Error("unexpected result", err)
			}
			if records, err := s.records.List(); err != nil || len(records) != 0 {
				t.Fatal("unexpected persisted record", err)
			}
		})
	}
}
