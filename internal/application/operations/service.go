// Package operations provides bounded, read-only operational investigations.
package operations

import (
	"context"
	"fmt"
	"math"
	"sync"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/config"
	metrics "github.com/jiawei-wang-dev/WatchOps-Lite/internal/retrieval/metrics"
)

type Metric struct {
	ID     string   `json:"id"`
	Value  *float64 `json:"value"`
	Status string   `json:"status"`
	Error  string   `json:"error,omitempty"`
	Query  string   `json:"query"`
}
type Snapshot struct {
	SystemID    string    `json:"system_id"`
	Service     string    `json:"service"`
	From        time.Time `json:"from"`
	To          time.Time `json:"to"`
	CollectedAt time.Time `json:"collected_at"`
	Source      string    `json:"source"`
	Metrics     []Metric  `json:"metrics"`
}
type Service struct {
	stores  map[string]metrics.Store
	targets map[string]config.OperationsTarget
	records *RecordStore
}

func New(targets map[string]config.OperationsTarget) (*Service, error) {
	s := &Service{stores: map[string]metrics.Store{}, targets: map[string]config.OperationsTarget{}}
	for id, target := range targets {
		if id != "relayim" {
			return nil, fmt.Errorf("unsupported operations system %q", id)
		}
		c, err := metrics.NewPrometheusClient(target.PrometheusURL, 3*time.Second)
		if err != nil {
			return nil, err
		}
		s.stores[id] = c
		if target.LogFile == "" {
			target.LogFile = "tmp/operations/relayim-logs.json"
		}
		if target.InvestigationDir == "" {
			target.InvestigationDir = "tmp/operations/investigations"
		}
		s.targets[id] = target
		s.records = NewRecordStore(target.InvestigationDir)
	}
	return s, nil
}

func (s *Service) Targets() map[string]map[string]string {
	result := map[string]map[string]string{}
	for id, t := range s.targets {
		result[id] = map[string]string{"service": "message-worker", "grafana_url": t.GrafanaURL, "chat_enabled": fmt.Sprint(t.ChatEnabled)}
	}
	return result
}
func (s *Service) Snapshot(ctx context.Context, id, service string, from, to time.Time) (Snapshot, error) {
	store, ok := s.stores[id]
	if !ok {
		return Snapshot{}, fmt.Errorf("unconfigured system")
	}
	if service != "message-worker" {
		return Snapshot{}, fmt.Errorf("supported service is message-worker")
	}
	if from.IsZero() || !to.After(from) || to.Sub(from) > time.Hour || to.After(time.Now().Add(time.Minute)) {
		return Snapshot{}, fmt.Errorf("time window must be ordered, at most one hour, and not in the future")
	}
	window := fmt.Sprintf("%ds", (to.Sub(from)+time.Second-1)/time.Second)
	definitions := []Metric{
		{ID: "accepted", Query: "sum(increase(relayim_message_publish_total{result=\"success\"}[" + window + "]))"},
		{ID: "stored", Query: "sum(increase(relayim_message_store_total{result=\"success\"}[" + window + "]))"},
		{ID: "publish_p95", Query: "(histogram_quantile(0.95,sum by(le)(rate(relayim_message_publish_duration_seconds_bucket[" + window + "]))) * 1000) >= 0"},
		{ID: "publish_errors", Query: "(100 * (sum(rate(relayim_message_publish_total{result!=\"success\"}[" + window + "])) or vector(0)) / sum(rate(relayim_message_publish_total[" + window + "]))) >= 0"},
		{ID: "route_lag", Query: "sum(clamp_min(kafka_consumergroup_lag{consumergroup=~\".*route.*\"}, 0))"},
		{ID: "store_lag", Query: "sum(clamp_min(kafka_consumergroup_lag{consumergroup=~\".*store.*\"}, 0))"},
		{ID: "pending", Query: "sum(relayim_redis_stream_pending)"},
		{ID: "connections", Query: "sum(relayim_websocket_connections)"},
		{ID: "queue_full", Query: "sum(increase(relayim_websocket_send_queue_full_total[" + window + "]))"},
		{ID: "worker_up", Query: "min(up{service=\"message-worker\"})"},
	}
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	var wg sync.WaitGroup
	// Fixed ten queries, three in flight, no retries.
	slots := make(chan struct{}, 3)
	for i := range definitions {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			case <-ctx.Done():
				definitions[i].Status = "error"
				definitions[i].Error = ctx.Err().Error()
				return
			}
			samples, err := store.Query(ctx, definitions[i].Query, to)
			definitions[i].Status = "no_data"
			if err != nil {
				definitions[i].Status = "error"
				definitions[i].Error = err.Error()
				return
			}
			// Every fixed query is a single aggregate. Never choose a series by order.
			if len(samples) > 1 {
				definitions[i].Status = "error"
				definitions[i].Error = "expected a single aggregate series"
				return
			}
			if len(samples) == 0 || math.IsNaN(samples[0].Value) || math.IsInf(samples[0].Value, 0) {
				return
			}
			value := samples[0].Value
			definitions[i].Value = &value
			definitions[i].Status = "ok"
		}(i)
	}
	wg.Wait()
	return Snapshot{id, service, from, to, time.Now().UTC(), "prometheus", definitions}, nil
}

// Diagnose only makes claims supported by the fixed read-only metric tool results.
func Diagnose(snapshot Snapshot) (string, []string) {
	values := map[string]float64{}
	for _, m := range snapshot.Metrics {
		if m.Status == "ok" && m.Value != nil {
			values[m.ID] = *m.Value
		}
	}
	lag, hasLag := values["route_lag"]
	storeLag, hasStore := values["store_lag"]
	up, hasUp := values["worker_up"]
	if hasLag && lag > 0 && hasStore && storeLag == 0 && hasUp && up == 0 {
		return "路由消费者积压，存储消费者无积压，路由 Worker 抓取失败。证据支持优先检查 Worker 可用性；抓取失败也可能来自网络或监控配置，需核对进程状态。", []string{"route_lag", "store_lag", "worker_up"}
	}
	if hasLag && lag == 0 && hasUp && up == 1 {
		return "路由积压已清空且 Worker 抓取正常。客户端最终是否收到消息仍需按消息 ID 核对。", []string{"route_lag", "worker_up"}
	}
	return "当前证据不足以确定故障根因，请检查缺失信号、服务日志与业务 Trace。", nil
}
