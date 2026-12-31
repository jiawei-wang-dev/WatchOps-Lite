package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/studio"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/memory/session"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestExplicitWorkspaceModel(t *testing.T) {
	db, err := session.OpenArchive(filepath.Join(t.TempDir(), "threads.db"), 8)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var requests []string
	model := &studio.Analyst{Model: studio.ModelAlias, Generate: func(_ context.Context, system, q string) (string, error) {
		requests = append(requests, q)
		return fmt.Sprintf("interpretation %d [E2]", len(requests)), nil
	}}
	r := gin.New()
	api := r.Group("/api/v1")
	MountArchive(api, db, model)
	route := "/api/v1/studio/investigations/wo-gateway-scope"
	post := func(q string, rev int, selected bool, service, origin string, code int) string {
		t.Helper()
		data, _ := json.Marshal(map[string]any{"revision": rev, "selection": studio.Selection{Kind: "sample", Span: 30, Point: 22}, "question": q})
		req := httptest.NewRequest("POST", route+"/turn", strings.NewReader(string(data)))
		req.Host = "127.0.0.1:4821"
		req.Header.Set("X-WatchOps-Client", "workspace")
		req.Header.Set("X-WatchOps-Project", "commerce")
		req.Header.Set("X-WatchOps-Service", service)
		req.Header.Set("Sec-Fetch-Site", "same-origin")
		req.Header.Set("Origin", origin)
		if selected {
			req.Header.Set("X-WatchOps-Analysis", studio.ModelAlias)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != code {
			t.Fatalf("unexpected %d expected %d", w.Code, code)
		}
		return w.Body.String()
	}
	const local = "http://127.0.0.1:4821"
	post("cross origin", 0, true, "payment", "https://example.invalid", 403)
	post("password=demo", 0, true, "payment", local, 422)
	before := post("keep this question local", 0, false, "payment", local, 201)
	if len(requests) > 0 || strings.Contains(before, "interpretation") {
		t.Fatal("implicit model use")
	}
	post("first", 1, true, "payment", local, 201)
	post("wrong scope", 2, true, "orders", local, 404)
	post("wrong revision", 1, true, "payment", local, 409)
	post("second", 2, true, "payment", local, 201)
	if len(requests) != 2 || strings.Contains(requests[0], "keep this") || !strings.Contains(requests[1], "interpretation 1") || !strings.Contains(requests[1], "first") {
		t.Fatal("scope or context error")
	}
	post("local gap", 3, false, "payment", local, 201)
	post("fresh", 4, true, "payment", local, 201)
	if len(requests) != 3 || strings.Contains(requests[2], "previous_model_turns") {
		t.Fatal("context crosses local-only boundary")
	}
	k := session.Scope{Session: "wo-gateway-scope", Project: "commerce", Service: "payment"}
	rows, err := db.Read(context.Background(), k)
	if err != nil || len(rows) != 5 {
		t.Fatal("persistence")
	}
	var turn savedTurn
	if json.Unmarshal(rows[2], &turn) != nil || turn.Analysis == nil || turn.Analysis.Text != "interpretation 2 [E2]" || turn.Report.Check() != nil {
		t.Fatal("missing separate interpretation")
	}
	// Only the deterministic report is made visible via MCP.
	payload, _ := json.Marshal(shared{turn.Project, turn.Service, turn.Index, turn.Report})
	if strings.Contains(string(payload), "interpretation") {
		t.Fatal("model reply in shared evidence")
	}
}
