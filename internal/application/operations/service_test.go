package operations

import (
	"context"
	"errors"
	metrics "github.com/jiawei-wang-dev/WatchOps-Lite/internal/retrieval/metrics"
	"strings"
	"testing"
	"time"
)

type fakeStore struct {
	value float64
	err   error
}

func (f fakeStore) Query(context.Context, string, time.Time) ([]metrics.Sample, error) {
	if f.err != nil {
		return nil, f.err
	}
	return []metrics.Sample{{Value: f.value}}, nil
}
func TestSnapshotValidationAndFailures(t *testing.T) {
	now := time.Now()
	s := &Service{stores: map[string]metrics.Store{"relayim": fakeStore{value: 3}}}
	for _, test := range []struct {
		id, service string
		from, to    time.Time
	}{
		{"unknown", "message-worker", now.Add(-time.Minute), now},
		{"relayim", "other", now.Add(-time.Minute), now},
		{"relayim", "message-worker", now, now},
		{"relayim", "message-worker", now.Add(-2 * time.Hour), now},
	} {
		if _, err := s.Snapshot(context.Background(), test.id, test.service, test.from, test.to); err == nil {
			t.Fatal("invalid request accepted")
		}
	}
	snapshot, err := s.Snapshot(context.Background(), "relayim", "message-worker", now.Add(-time.Minute), now)
	if err != nil || len(snapshot.Metrics) != 10 {
		t.Fatalf("%+v %v", snapshot, err)
	}
	for _, m := range snapshot.Metrics {
		if m.Status != "ok" || *m.Value != 3 {
			t.Fatal(m)
		}
	}
	s.stores["relayim"] = fakeStore{err: errors.New("unavailable")}
	snapshot, _ = s.Snapshot(context.Background(), "relayim", "message-worker", now.Add(-time.Minute), now)
	for _, m := range snapshot.Metrics {
		if m.Status != "error" || m.Value != nil {
			t.Fatal("failure produced value", m)
		}
	}
}
func TestDiagnosisEvidenceAndMissingData(t *testing.T) {
	metric := func(id string, value float64) Metric { return Metric{ID: id, Value: &value, Status: "ok"} }
	tests := []struct {
		metrics   []Metric
		text      string
		citations int
	}{
		{[]Metric{metric("route_lag", 12), metric("store_lag", 0), metric("worker_up", 0)}, "路由消费者积压", 3},
		{[]Metric{metric("route_lag", 0), metric("worker_up", 1)}, "积压已清空", 2},
		{[]Metric{metric("route_lag", 12)}, "证据不足", 0},
		{nil, "证据不足", 0},
	}
	for _, test := range tests {
		text, ids := Diagnose(Snapshot{Metrics: test.metrics})
		if !strings.Contains(text, test.text) || len(ids) != test.citations {
			t.Fatalf("%s %v", text, ids)
		}
	}
}
