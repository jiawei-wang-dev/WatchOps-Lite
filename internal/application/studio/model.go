// Package studio creates attributable reports from bounded sources. No model,
// user-provided measurement, previous project's data, or wall clock is used for samples.
package studio

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
)

type Text [2]string

func Tx(zh, en string) Text { return Text{zh, en} }

type Target struct {
	CatalogKey   string   `json:"catalogKey,omitempty"`
	ID           string   `json:"id"`
	Project      string   `json:"project"`
	Name         string   `json:"name"`
	Capabilities []string `json:"capabilities"`
	Samples      []Point  `json:"samples,omitempty"`
}
type Point struct {
	T        int     `json:"t"`
	Rate     int     `json:"rate"`
	Requests int     `json:"requests"`
	Bad      int     `json:"bad"`
	Error    float64 `json:"error"`
	Latency  int     `json:"latency"`
	CPU      int     `json:"usage"`
	Severity int     `json:"severity"`
}
type Metric struct {
	Key   string  `json:"key"`
	Limit float64 `json:"limit,omitempty"`
}
type Project struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

//go:embed samples.json
var file []byte
var dataset struct {
	Projects []Project `json:"projects"`
	Services []Target  `json:"services"`
	Measures []Metric  `json:"measures"`
}

func init() {
	if err := json.Unmarshal(file, &dataset); err != nil {
		panic(err)
	}
	for _, s := range dataset.Services {
		if slices.Contains(s.Capabilities, "sample") && len(s.Samples) != 216 {
			panic("incomplete sample source")
		}
	}
}

var ErrRange = errors.New("unavailable source or invalid selection")

func Find(project, service string) (Target, bool) {
	for _, s := range dataset.Services {
		if s.ID == service && s.Project == project {
			return s, true
		}
	}
	return Target{}, false
}
func Supports(p, s, cap string) bool {
	t, ok := Find(p, s)
	return ok && slices.Contains(t.Capabilities, cap)
}
func Catalog() any {
	targets := slices.Clone(dataset.Services)
	for i := range targets {
		targets[i].Samples = nil
	}
	return map[string]any{"projects": dataset.Projects, "services": targets, "source": "local catalog; sample is simulated, delivery_replay is historical"}
}
func Projects() []Project { return slices.Clone(dataset.Projects) }
func Targets() []Target   { return slices.Clone(dataset.Services) }

type Selection struct {
	Kind  string `json:"kind"`
	Span  int    `json:"span"`
	At    int    `json:"at"`
	Point int    `json:"point"`
	First *int   `json:"first,omitempty"`
}

func (s Selection) Begin() int {
	if s.First != nil {
		return *s.First
	}
	return s.Point
}
func (s Selection) Same(b Selection) bool {
	return s.Kind == b.Kind && s.Span == b.Span && s.At == b.At && s.Point == b.Point && s.Begin() == b.Begin()
}
func (s Selection) Bounds() (int, int) { return s.At - s.Span + s.Begin(), s.At - s.Span + s.Point }
func (s Selection) Validate(t Target) error {
	if !slices.Contains(t.Capabilities, s.Kind) {
		return ErrRange
	}
	if s.Kind == "delivery_replay" {
		if s != (Selection{Kind: s.Kind}) {
			return ErrRange
		}
		return nil
	}
	if s.Kind != "sample" || !slices.Contains([]int{15, 30, 60, 180}, s.Span) || s.At < -15 || s.At > 20 || s.Begin() < 0 || s.Point < s.Begin() || s.Point > s.Span {
		return ErrRange
	}
	return nil
}

type Fact struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Label  Text   `json:"label"`
	Source string `json:"source"`
	When   string `json:"when"`
	Value  string `json:"value"`
	Raw    string `json:"raw"`
	State  string `json:"state"`
}
type Step struct {
	Tool  string   `json:"tool"`
	Label Text     `json:"label"`
	Refs  []string `json:"refs"`
	State string   `json:"state"`
}
type Hypothesis struct {
	ID    string   `json:"id"`
	Title Text     `json:"title"`
	State string   `json:"state"`
	Why   Text     `json:"why"`
	Refs  []string `json:"refs"`
	Next  Text     `json:"next"`
}
type Event struct {
	At    string   `json:"at"`
	Label Text     `json:"label"`
	Refs  []string `json:"refs"`
}
type Difference struct {
	Key    string `json:"key"`
	Label  Text   `json:"label"`
	Before string `json:"before"`
	After  string `json:"after"`
	Delta  string `json:"delta"`
	Limit  string `json:"limit,omitempty"`
	State  string `json:"state"`
	Ref    string `json:"ref"`
}
type Report struct {
	Selection    Selection    `json:"selection"`
	Source       string       `json:"source"`
	Window       string       `json:"window"`
	Baseline     string       `json:"baseline"`
	Focus        string       `json:"focus"`
	Title        Text         `json:"title"`
	Body         Text         `json:"body"`
	Refs         []string     `json:"refs"`
	Limits       Text         `json:"limits"`
	Next         Text         `json:"next"`
	Verification Text         `json:"verification"`
	Status       string       `json:"status"`
	Evidence     []Fact       `json:"evidence"`
	Steps        []Step       `json:"steps"`
	Hypotheses   []Hypothesis `json:"hypotheses"`
	Timeline     []Event      `json:"timeline"`
	Diff         []Difference `json:"diff"`
	Series       []Point      `json:"series,omitempty"`
}

func (r *Report) Add(kind string, label Text, source, when, value, raw, state string) string {
	id := fmt.Sprintf("E%d", len(r.Evidence)+1)
	r.Evidence = append(r.Evidence, Fact{id, kind, label, source, when, value, raw, state})
	return id
}
func (r *Report) Check() error {
	seen := map[string]bool{}
	for _, e := range r.Evidence {
		if seen[e.ID] || e.ID == "" || e.Source == "" {
			return ErrRange
		}
		seen[e.ID] = true
	}
	groups := [][]string{r.Refs}
	for _, s := range r.Steps {
		groups = append(groups, s.Refs)
	}
	for _, h := range r.Hypotheses {
		groups = append(groups, h.Refs)
	}
	for _, e := range r.Timeline {
		groups = append(groups, e.Refs)
	}
	for _, d := range r.Diff {
		groups = append(groups, []string{d.Ref})
	}
	for _, refs := range groups {
		for _, id := range refs {
			if !seen[id] {
				return ErrRange
			}
		}
	}
	if len(seen) == 0 && r.Status == "verified" {
		return ErrRange
	}
	return nil
}
func includes(query string, words ...string) bool {
	q := strings.ToLower(query)
	for _, word := range words {
		if strings.Contains(q, word) {
			return true
		}
	}
	return false
}
func (r *Report) AddStep(tool string, label Text, refs ...string) {
	r.Steps = append(r.Steps, Step{tool, label, refs, "ok"})
}
func jsonText(v any) string { b, _ := json.MarshalIndent(v, "", "  "); return string(b) }
