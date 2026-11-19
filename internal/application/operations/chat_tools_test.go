package operations

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/config"
	retrievallogs "github.com/jiawei-wang-dev/WatchOps-Lite/internal/retrieval/logs"
	retrievalmetrics "github.com/jiawei-wang-dev/WatchOps-Lite/internal/retrieval/metrics"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/common"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/logs"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/tools/metrics"
)

func TestChatToolsUseRealAdaptersAndRejectWrongTarget(t *testing.T) {
	now := time.Now().UTC()
	tr := common.TimeRange{From: now.Add(-time.Minute).Format(time.RFC3339), To: now.Format(time.RFC3339)}
	file := filepath.Join(t.TempDir(), "logs.json")
	bundle := LogBundle{CollectedAt: now, From: now.Add(-time.Hour), To: now, Entries: []retrievallogs.Event{{ID: "real-event", Service: "kafka", Timestamp: now.Add(-time.Second), Level: "warn", Message: "Route 心跳过期", Attributes: map[string]any{"event": "heartbeat_expired"}}}}
	data, err := json.Marshal(bundle)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	s := &Service{stores: map[string]retrievalmetrics.Store{"relayim": fakeStore{value: 3}}, targets: map[string]config.OperationsTarget{"relayim": {LogFile: file}}}
	tools, err := s.ChatRuntimes()
	if err != nil {
		t.Fatal(err)
	}
	m, err := common.ExecuteRuntime(context.Background(), tools[metrics.Name], metrics.Input{Service: "message-worker", TimeRange: tr, MetricName: "route_lag"})
	if err != nil || len(m.Evidence) != 10 || m.Metadata["mode"] != "prometheus" || m.Metadata["fallback_used"] == true {
		t.Fatalf("%+v %v", m, err)
	}
	l, err := common.ExecuteRuntime(context.Background(), tools[logs.Name], logs.Input{Service: "message-worker", TimeRange: tr, Keywords: []string{"Kafka"}})
	if err != nil || len(l.Evidence) != 1 || l.Evidence[0].SourceName != "relayim-docker-log-collector" {
		t.Fatalf("%+v %v", l, err)
	}
	l, err = common.ExecuteRuntime(context.Background(), tools[logs.Name], logs.Input{Service: "message-worker", TimeRange: tr, Level: "error"})
	if err != nil || len(l.Evidence) != 0 {
		t.Fatalf("filter did not apply: %+v %v", l, err)
	}
	m, err = common.ExecuteRuntime(context.Background(), tools[metrics.Name], metrics.Input{Service: "checkout", TimeRange: tr})
	if err == nil || len(m.Evidence) != 0 {
		t.Fatal("wrong target accepted", m, err)
	}
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	l, err = common.ExecuteRuntime(context.Background(), tools[logs.Name], logs.Input{Service: "message-worker", TimeRange: tr})
	if err == nil || len(l.Evidence) != 0 || l.Metadata["mode"] == "mock" {
		t.Fatal("missing source invented evidence", l, err)
	}
}
