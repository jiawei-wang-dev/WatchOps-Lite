package bootstrap

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/cloudwego/eino/schema"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/config"
)

func TestModelRequestKeepsOutputLimitAndDisablesThinking(t *testing.T) {
	var body map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"local-test","object":"chat.completion","model":"local-test","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`))
	}))
	defer server.Close()
	cfg := config.Default().LLM
	cfg.Model, cfg.BaseURL, cfg.MaxTokens, cfg.DisableThinking = "local-test", server.URL+"/v1", 1536, true
	m, err := newOpenAICompatibleModel(context.Background(), cfg, "test-only-not-a-provider-key")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.Generate(context.Background(), []*schema.Message{schema.UserMessage("test")}); err != nil {
		t.Fatal(err)
	}
	if body["max_tokens"] != float64(1536) || body["enable_thinking"] != false {
		t.Fatalf("model request limits missing: max_tokens=%v enable_thinking=%v", body["max_tokens"], body["enable_thinking"])
	}
}
