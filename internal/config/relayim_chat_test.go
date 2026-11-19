package config

import "testing"

func TestRelayIMChatProfileKeepsRealBackendsAndBudgets(t *testing.T) {
	cfg, err := Load("../../configs/relayim-chat.json")
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Logs.Backend != "relayim" || cfg.Metrics.Backend != "relayim" || cfg.Logs.FallbackToMock || cfg.Metrics.FallbackToMock || cfg.Traces.FallbackToMock || !cfg.Elasticsearch.Enabled {
		t.Fatal("live profile permits mock or has no real Runbook backend")
	}
	if cfg.Agent.MaxIterations != 6 || cfg.Agent.MaxToolCalls != 6 || cfg.LLM.MaxTokens != 1536 || !cfg.Agent.EnableRepeatedToolDetection {
		t.Fatal("unbounded live profile")
	}
}
