package eino

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	openaimodel "github.com/cloudwego/eino-ext/components/model/openai"
)

func TestProviderFailureStatusDoesNotExposeBodyOrKey(t *testing.T) {
	kind, message := fallbackErrorSummary(fmt.Errorf("Eino ReAct execution failed: %w", &openaimodel.APIError{HTTPStatusCode: 429, Message: "secret-prompt sk-test-key"}))
	if kind != "llm_http_429" || strings.Contains(message, "secret") || strings.Contains(message, "sk-test") {
		t.Fatalf("unsafe provider status summary: %s %s", kind, message)
	}
}

func TestProviderStatusCannotBeSpoofedByErrorText(t *testing.T) {
	kind, message := fallbackErrorSummary(errors.New("untrusted status code: 429, secret-prompt"))
	if strings.HasPrefix(kind, "llm_http_") || strings.Contains(message, "secret") {
		t.Fatalf("untyped error treated as provider status: %s %s", kind, message)
	}
}
