package bootstrap

import (
	"context"
	"encoding/json"
	"github.com/cloudwego/eino/components/model"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/cloudwego/eino/schema"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/config"
)

func TestWorkspaceOptionalProvider(t *testing.T) {
	b, err := os.ReadFile("../../configs/deepseek.example.json")
	if err != nil {
		t.Fatal(err)
	}
	var profile struct {
		LLM config.LLMConfig `json:"llm"`
	}
	if err = json.Unmarshal(b, &profile); err != nil {
		t.Fatal(err)
	}
	cfg := profile.LLM
	if cfg.Enabled || cfg.APIKeyEnv != "DEEPSEEK_API_KEY" || cfg.BaseURL != "https://api.deepseek.com" || cfg.Model != "deepseek-flash" {
		t.Fatal("unexpected sample profile")
	}
	// Exercise the real adapter locally. The test never reads a user's credential.
	const dummy = "local-test-marker"
	var stage atomic.Int32
	var redirects atomic.Int32
	dst := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { redirects.Add(1) }))
	defer dst.Close()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" || r.Method != "POST" || r.Header.Get("Authorization") != "Bearer "+dummy {
			t.Error("request path or auth")
		}
		var input struct {
			Model    string `json:"model"`
			Thinking struct {
				Type string `json:"type"`
			} `json:"thinking"`
			MaxTokens int `json:"max_tokens"`
		}
		if json.NewDecoder(r.Body).Decode(&input) != nil || input.Model != cfg.Model || input.Thinking.Type != "disabled" || input.MaxTokens != 1536 {
			t.Errorf("unexpected model settings: %+v", input)
		}
		if stage.Load() == 1 {
			http.Redirect(w, r, dst.URL, 307)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":"test","object":"chat.completion","model":"deepseek-flash","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`))
	}))
	defer s.Close()
	cfg.BaseURL = s.URL
	ctx := context.Background()
	chat, err := newOpenAICompatibleModel(ctx, cfg, dummy)
	if err != nil {
		t.Fatal(err)
	}
	msg := []*schema.Message{schema.UserMessage("test")}
	out, err := chat.Generate(ctx, msg)
	if err != nil || out.Content != "ok" {
		t.Fatal("local adapter failed", err)
	}
	stage.Store(1)
	if _, err = chat.Generate(ctx, msg); err == nil || redirects.Load() != 0 {
		t.Fatal("provider redirect was followed")
	}
}

func TestModelProfileIsolation(t *testing.T) {
	calls := 0
	factory := func(ctx context.Context, c config.LLMConfig, k string) (model.ToolCallingChatModel, error) {
		calls++
		if k != "inert-test-value" || c.Model != "deepseek-flash" || !c.DisableThinking || c.BaseURL != "https://gateway.invalid/v1" {
			t.Fatal("profile mismatch")
		}
		return bootstrapModelStub{}, nil
	}
	fixture := func(base string) string {
		raw, _ := json.Marshal(map[string]string{"model": "deepseek-flash", "api_key": "inert-test-value", "base_url": base})
		return string(raw)
	}
	for _, base := range []string{"", "http://gateway.invalid/v1", "https://user@gateway.invalid/v1", "https://gateway.invalid/anything", "https://gateway.invalid/v1?x=v", "https://gateway.invalid/v1#fragment"} {
		if parseWorkspaceModel(strings.NewReader(fixture(base)), factory) != nil {
			t.Error("accepted invalid model profile")
		}
	}
	valid := fixture("https://gateway.invalid/v1")
	for _, profile := range []string{valid + valid, strings.Repeat(" ", 2048) + valid, strings.Replace(valid, "deepseek-flash", "other", 1)} {
		if parseWorkspaceModel(strings.NewReader(profile), factory) != nil {
			t.Error("accepted invalid profile payload")
		}
	}
	if calls != 0 {
		t.Fatal("unexpected initialization")
	}
	a := parseWorkspaceModel(strings.NewReader(valid), factory)
	if !a.Ready() || calls != 1 {
		t.Fatal("valid model profile not recognized")
	}
	if _, err := a.Generate(context.Background(), "system", "question"); err == nil || !strings.HasPrefix(err.Error(), "workspace model unavailable") {
		t.Fatal("provider details exposed")
	}
}
