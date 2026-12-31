package studio

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestAnalysisPromptContents(t *testing.T) {
	r := &Report{Source: "observations", Selection: Selection{Kind: "agent"},
		Evidence: []Fact{
			{ID: "E1", Kind: "logs", State: "live", Value: "private field", Raw: "raw payload", Source: "secret server", When: "private timestamp"},
			{ID: "E2", Kind: "traces", State: "outside", Value: "elsewhere"},
			{ID: "E3", Kind: "user_defined", State: "live"},
		}, Body: Tx("private answer", "internal response"), Timeline: []Event{{At: "private event"}},
	}
	history := []Exchange{{"earliest", "too old"}, {"previous", "prior reply"}, {"recent", "visible"}}
	out, err := makePrompt("current", history, r)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"current", "previous", "recent", "logs", "E1", "live"} {
		if !strings.Contains(out, want) {
			t.Fatal("missing", want)
		}
	}
	for _, deny := range []string{"private", "raw payload", "secret server", "elsewhere", "E2", "E3", "earliest", "user_defined"} {
		if strings.Contains(out, deny) {
			t.Fatal("leaked", deny)
		}
	}
	for _, q := range []string{"api_key: local-test-only", "Bearer not-a-secret", "password=local-test-only", "密钥：不要传递"} {
		if _, err := makePrompt(q, nil, r); err == nil {
			t.Fatal("sensitive question allowed")
		}
	}
	r.Selection.Kind = "manual"
	if _, err := makePrompt("yes", nil, r); err == nil {
		t.Fatal("manual notes must stay local")
	}
}
func TestAnalysisFailureIsNotEvidence(t *testing.T) {
	target, _ := Find("commerce", "payment")
	r, err := Sample(target, Selection{Kind: "sample", Span: 30, Point: 22}, "what changed?")
	if err != nil {
		t.Fatal(err)
	}
	calls := 0
	a := &Analyst{Model: ModelAlias, Generate: func(ctx context.Context, sys, prompt string) (string, error) {
		calls++
		for _, word := range []string{"654", "4.99", "10:22", "E2", "simulation"} {
			if !strings.Contains(prompt, word) {
				t.Fatal("missing", word)
			}
		}
		return "provider failure text", errors.New("do not expose provider errors")
	}}
	reply := a.Interpret(context.Background(), "what changed?", nil, r)
	if reply.State != "unavailable" || reply.Text != "" || r.Source != "simulation" || r.Check() != nil || calls != 1 {
		t.Fatal("incorrect failure handling")
	}
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	a.Interpret(canceled, "what?", nil, r)
	if calls != 1 {
		t.Fatal("canceled request was sent")
	}
	if a.Interpret(context.Background(), "password=example", nil, r).State != "blocked" || calls != 1 {
		t.Fatal("sensitive request sent")
	}
}
