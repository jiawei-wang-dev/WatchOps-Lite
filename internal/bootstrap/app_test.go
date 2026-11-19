package bootstrap

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/config"
)

func TestChatWithoutOptionalMySQLDoesNotPassTypedNilMemory(t *testing.T) {
	cfg := config.Default()
	cfg.MySQL.Enabled, cfg.LLM.Enabled = false, false
	cfg.Redis.Address = "127.0.0.1:1"
	cfg.Redis.DialTimeout = config.Duration(10 * time.Millisecond)
	app, err := New(cfg, slog.New(slog.NewJSONHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer app.redisClient.Close()
	now := time.Now().UTC()
	body, _ := json.Marshal(map[string]any{"session_id": "no-mysql", "message": "查询 checkout 最近 10 分钟错误率", "time_context": map[string]string{"from": now.Add(-10 * time.Minute).Format(time.RFC3339), "to": now.Format(time.RFC3339)}})
	for _, path := range []string{"/api/v1/chat", "/api/v1/chat/multi-agent"} {
		r := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		app.server.Handler.ServeHTTP(w, r)
		if w.Code != http.StatusOK {
			t.Fatalf("%s: status=%d body=%s", path, w.Code, w.Body.String())
		}
	}
}

func TestNewStartsWithElasticsearchDisabled(t *testing.T) {
	cfg := config.Default()
	cfg.Elasticsearch.Enabled = false
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))

	app, err := New(cfg, logger)
	if err != nil {
		t.Fatalf("New() error = %v", err)
	}
	if app.elasticsearchClient != nil {
		t.Fatal("Elasticsearch client was created while disabled")
	}
	if app.mysqlClient != nil {
		t.Fatal("MySQL client was created while disabled")
	}

	request := httptest.NewRequest(
		http.MethodPost,
		"/api/v1/feedback",
		bytes.NewBufferString(`{"request_id":"req","session_id":"ses","rating":"up"}`),
	)
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	app.server.Handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("feedback status = %d, want %d", recorder.Code, http.StatusServiceUnavailable)
	}

	if err := app.redisClient.Close(); err != nil {
		t.Fatalf("close Redis client: %v", err)
	}
	if app.elasticsearchClient != nil {
		_ = app.elasticsearchClient.Close(context.Background())
	}
}

func TestNewContinuesWhenMySQLIsUnavailable(t *testing.T) {
	cfg := config.Default()
	cfg.MySQL.Enabled = true
	cfg.MySQL.DSN = "watchops:watchops@tcp(127.0.0.1:1)/watchops_lite"
	cfg.MySQL.RequestTimeout = config.Duration(20 * time.Millisecond)
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))

	app, err := New(cfg, logger)
	if err != nil {
		t.Fatalf("New() error = %v, want resilient startup", err)
	}
	if app.mysqlClient == nil {
		t.Fatal("MySQL client was not retained for later recovery")
	}

	request := httptest.NewRequest(
		http.MethodPost,
		"/api/v1/feedback",
		bytes.NewBufferString(`{"request_id":"req","session_id":"ses","rating":"down"}`),
	)
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	app.server.Handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("feedback status = %d, want %d", recorder.Code, http.StatusServiceUnavailable)
	}

	if err := app.mysqlClient.Close(); err != nil {
		t.Fatalf("close MySQL client: %v", err)
	}
	if err := app.redisClient.Close(); err != nil {
		t.Fatalf("close Redis client: %v", err)
	}
}

func TestNewContinuesWhenElasticsearchLogsAreUnavailable(t *testing.T) {
	cfg := config.Default()
	cfg.Elasticsearch.Enabled = true
	cfg.Elasticsearch.Addresses = []string{"http://127.0.0.1:1"}
	cfg.Elasticsearch.RequestTimeout = config.Duration(20 * time.Millisecond)
	cfg.Logs.Backend = "elasticsearch"
	cfg.Logs.FallbackToMock = true
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))

	app, err := New(cfg, logger)
	if err != nil {
		t.Fatalf("New() error = %v, want resilient logs startup", err)
	}
	if app.elasticsearchClient == nil {
		t.Fatal("Elasticsearch client was not retained for later recovery")
	}

	if err := app.elasticsearchClient.Close(context.Background()); err != nil {
		t.Fatalf("close Elasticsearch client: %v", err)
	}
	if err := app.redisClient.Close(); err != nil {
		t.Fatalf("close Redis client: %v", err)
	}
}

func TestNewContinuesWhenPrometheusMetricsAreUnavailable(t *testing.T) {
	cfg := config.Default()
	cfg.Metrics.Backend = "prometheus"
	cfg.Metrics.BaseURL = "http://127.0.0.1:1"
	cfg.Metrics.RequestTimeout = config.Duration(20 * time.Millisecond)
	cfg.Metrics.FallbackToMock = true
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))

	app, err := New(cfg, logger)
	if err != nil {
		t.Fatalf("New() error = %v, want resilient metrics startup", err)
	}

	if err := app.redisClient.Close(); err != nil {
		t.Fatalf("close Redis client: %v", err)
	}
}

func TestNewContinuesWhenJaegerTracesAreUnavailable(t *testing.T) {
	cfg := config.Default()
	cfg.Traces.Backend = "jaeger"
	cfg.Traces.BaseURL = "http://127.0.0.1:1"
	cfg.Traces.RequestTimeout = config.Duration(20 * time.Millisecond)
	cfg.Traces.FallbackToMock = true
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))

	app, err := New(cfg, logger)
	if err != nil {
		t.Fatalf("New() error = %v, want resilient trace startup", err)
	}

	if err := app.redisClient.Close(); err != nil {
		t.Fatalf("close Redis client: %v", err)
	}
}
