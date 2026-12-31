package harness

import (
	"context"
	"errors"
	"slices"
)

// ConsoleRun projects the actual deterministic runner output. It excludes
// normalized arguments, prompts, raw tool payloads and internal metadata.
type ConsoleRun struct {
	ID          string            `json:"id"`
	Tools       []ConsoleTool     `json:"tools"`
	Evidence    []EvidenceFixture `json:"evidence"`
	Guides      []string          `json:"guides"`
	Findings    []Finding         `json:"findings"`
	Limitations []string          `json:"limitations"`
	Missing     []string          `json:"missing"`
	Unexpected  []string          `json:"unexpected"`
}
type ConsoleTool struct {
	Name string   `json:"name"`
	OK   bool     `json:"ok"`
	IDs  []string `json:"ids"`
}
type Finding struct {
	Text string   `json:"text"`
	IDs  []string `json:"ids"`
}

// RunConsoleScenario uses a fixed fixture clock and restricts retrieval to
// documents from the current service. No external services or models are used.
func RunConsoleScenario(ctx context.Context, dataset Dataset, s Scenario) (ConsoleRun, error) {
	service := s.ExpectedSlots["service"]
	if service == "" {
		return ConsoleRun{}, errors.New("missing service")
	}
	scoped := Dataset{FixedNow: dataset.FixedNow}
	for _, item := range dataset.Scenarios {
		if item.ExpectedSlots["service"] == service {
			scoped.Scenarios = append(scoped.Scenarios, item)
		}
	}
	run, err := executeScenario(ctx, scoped, s)
	if err != nil {
		return ConsoleRun{}, err
	}
	out := ConsoleRun{ID: s.CaseID, Guides: run.retrievedIDs}
	actual := toolNames(run.output.ToolRuns)
	out.Missing = missingStrings(s.RequiredTools, actual)
	for _, tool := range run.output.ToolRuns {
		out.Tools = append(out.Tools, ConsoleTool{tool.Tool, tool.Success, tool.EvidenceIDs})
		if slices.Contains(s.ForbiddenTools, tool.Tool) || (!slices.Contains(s.RequiredTools, tool.Tool) && !slices.Contains(s.AcceptableTools, tool.Tool)) {
			out.Unexpected = append(out.Unexpected, tool.Tool)
		}
	}
	for _, e := range run.output.Evidence {
		out.Evidence = append(out.Evidence, EvidenceFixture{ID: e.ID, SourceType: e.SourceType, Content: e.Content})
	}
	for _, f := range run.output.Conclusions {
		out.Findings = append(out.Findings, Finding{f.Text, f.EvidenceIDs})
	}
	for _, l := range run.output.Limitations {
		out.Limitations = append(out.Limitations, l.Message)
	}
	return out, nil
}
