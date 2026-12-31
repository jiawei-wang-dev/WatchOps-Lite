package bootstrap

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/cloudwego/eino/schema"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/studio"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/config"
)

// The launcher provides a single-use anonymous pipe. No key in config,
// process arguments or environment. The normal Agent and offline demo retain
// their local defaults even when the optional workspace model is available.
func workspaceAnalyst() *studio.Analyst {
	fd, err := strconv.Atoi(os.Getenv("WATCHOPS_STUDIO_FD"))
	if err != nil || fd < 3 || fd > 65535 {
		return nil
	}
	f := os.NewFile(uintptr(fd), "watchops-model")
	if f == nil {
		return nil
	}
	defer f.Close()
	if info, err := f.Stat(); err != nil || info.Mode()&os.ModeNamedPipe == 0 {
		return nil
	}
	return parseWorkspaceModel(f, newOpenAICompatibleModel)
}

func parseWorkspaceModel(f io.Reader, factory chatModelFactory) *studio.Analyst {
	var profile struct {
		Name string `json:"model"`
		Base string `json:"base_url"`
		Key  string `json:"api_key"`
	}
	data, err := io.ReadAll(io.LimitReader(f, 2048))
	if err != nil || len(data) >= 2048 || json.Unmarshal(data, &profile) != nil {
		return nil
	}
	u, err := url.Parse(profile.Base)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.Host != u.Hostname() || u.RawQuery != "" || u.Fragment != "" || u.RawPath != "" || (u.Path != "" && u.Path != "/v1") || len(profile.Key) < 8 || strings.TrimSpace(profile.Key) != profile.Key || strings.ContainsAny(profile.Key, "\r\n \t") || profile.Name != studio.ModelAlias {
		return nil
	}
	conf := config.LLMConfig{Provider: "openai_compatible", BaseURL: profile.Base, Model: profile.Name, MaxTokens: 640, Temperature: 0.15, RequestTimeout: config.Duration(21 * time.Second), DisableThinking: true, Enabled: true}
	chat, err := factory(context.Background(), conf, profile.Key)
	if err != nil || chat == nil {
		return nil
	}
	return &studio.Analyst{Model: profile.Name, Generate: func(ctx context.Context, system, q string) (string, error) {
		resp, err := chat.Generate(ctx, []*schema.Message{schema.SystemMessage(system), schema.UserMessage(q)})
		if err != nil || resp == nil || strings.Contains(resp.Content, profile.Key) || (resp.ResponseMeta != nil && resp.ResponseMeta.FinishReason == "length") {
			return "", errors.New("workspace model unavailable")
		}
		return resp.Content, nil
	}}
}
