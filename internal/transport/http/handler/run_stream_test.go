package handler

import (
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/memory/session"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/observability"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/transport/http/dto"
	"go.opentelemetry.io/otel/attribute"
)

func tracedRequest(app *gin.Engine, method, path, project, service, body string, trace bool) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/api/v1/"+path, strings.NewReader(body))
	req.Header.Set("X-WatchOps-Project", project)
	req.Header.Set("X-WatchOps-Service", service)
	req.Header.Set("X-WatchOps-Client", "workspace")
	req.Header.Set("X-WatchOps-Revision", "0")
	if trace {
		req.Header.Set("X-WatchOps-Trace", "1")
		req.Header.Set("Accept", "text/event-stream")
	}
	w := httptest.NewRecorder()
	app.ServeHTTP(w, req)
	return w
}

func TestStudioStreamTraceInArchive(t *testing.T) {
	app := studioRouter(t)
	path := "studio/investigations/wo-streamsample"
	query := `{"selection":{"kind":"sample","span":30,"point":22},"revision":0,"question":"Payment 对比错误率"}`
	w := tracedRequest(app, "POST", path+"/turn", "commerce", "payment", query, true)
	body := w.Body.String()
	if w.Code != 200 || !w.Flushed || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/event-stream") || strings.Count(body, "event: inspection_step\n") != 4 || strings.Count(body, "event: watchops_trace\n") < 3 || !strings.Contains(body, "event: inspection_completed") || strings.Contains(body, "Payment 对比错误率") {
		t.Fatalf("invalid SSE %d %s", w.Code, body)
	}
	got := tracedRequest(app, "GET", path, "commerce", "payment", "", true)
	var q struct{ Turns []savedTurn }
	if json.Unmarshal(got.Body.Bytes(), &q) != nil || len(q.Turns) != 1 || q.Turns[0].Trace == nil {
		t.Fatalf("missing archive %d", got.Code)
	}
	turn := q.Turns[0]
	if !turn.Stream || len(turn.Events) != 4 || len(turn.Trace.Spans) < 8 || len(turn.Report.Evidence) != 4 {
		t.Fatal("lost measurements or references")
	}
	// Rebuilding from the wire must yield the exact IDs, statuses and timings
	// in the saved trace. This also detects snapshots that never close the root.
	seen := map[string]observability.RunSpan{}
	for _, frame := range strings.Split(body, "\n\n") {
		raw, ok := strings.CutPrefix(frame, "event: watchops_trace\ndata: ")
		if !ok {
			continue
		}
		var d observability.RunTrace
		if json.Unmarshal([]byte(raw), &d) != nil || d.TraceID != turn.Trace.TraceID {
			t.Fatal("wrong delta")
		}
		for _, s := range d.Spans {
			seen[s.ID] = s
		}
	}
	for _, s := range turn.Trace.Spans {
		if seen[s.ID] != s || s.Status == "running" {
			t.Fatalf("wire mismatch %v", s)
		}
	}
	for _, p := range [][2]string{{"commerce", "orders"}, {"messaging", "message-worker"}} {
		denied := tracedRequest(app, "GET", path, p[0], p[1], "", true)
		if denied.Code != 404 || strings.Contains(denied.Body.String(), turn.Trace.TraceID) {
			t.Fatal("scope leak")
		}
	}
	conflict := tracedRequest(app, "POST", path+"/turn", "commerce", "payment", query, true)
	if conflict.Code != 409 || strings.Contains(conflict.Body.String(), "watchops_trace") {
		t.Error("invalid request started trace stream")
	}
	old := tracedRequest(app, "POST", path+"old/turn", "commerce", "payment", query, false)
	if old.Code != 201 || strings.Contains(old.Body.String(), `"trace":`) {
		t.Error("legacy JSON capture changed")
	}
}

func TestToolTraceStreamIsRequestLocal(t *testing.T) {
	app := gin.New()
	db, err := session.OpenArchive(filepath.Join(t.TempDir(), "test.db"), 8)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	group := app.Group("/api/v1")
	MountArchive(group, db, nil)
	group.POST("/chat/stream", func(c *gin.Context) {
		c.Header("Content-Type", "text/event-stream")
		ctx := c.Request.Context()
		w := newSerialSSEWriter(ctx, c.Writer, c.Writer)
		_, span := observability.StartSpan(ctx, "tool.runtime.execute", attribute.String("message", "sensitive-value"))
		w.Write("tool_call_started", gin.H{"tool": "query_logs"})
		span.End()
		w.Write("tool_call_completed", gin.H{"tool": "query_logs"})
		w.Write("final_answer", gin.H{"message": "OK"})
	})
	id := "wo-scopedagent"
	body := `{"session_id":"wo-scopedagent","message":"Payment"}`
	w := tracedRequest(app, "POST", "chat/stream", "commerce", "payment", body, true)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "watchops_trace") || !strings.Contains(w.Body.String(), "tool.runtime.execute") || strings.Contains(w.Body.String(), "sensitive-value") {
		t.Fatalf("bad trace %s", w.Body.String())
	}
	got := tracedRequest(app, "GET", "studio/investigations/"+id, "commerce", "payment", "", true)
	var q struct{ Turns []savedTurn }
	if json.Unmarshal(got.Body.Bytes(), &q) != nil || len(q.Turns) != 1 || q.Turns[0].Trace == nil || len(q.Turns[0].Events) != 3 || len(q.Turns[0].Trace.Spans) != 2 {
		t.Fatal("tool spans did not persist independently of raw events")
	}
	legacy := tracedRequest(app, "POST", "chat/stream", "commerce", "payment", strings.Replace(body, id, id+"old", 1), false)
	if legacy.Code != 200 || strings.Contains(legacy.Body.String(), "watchops_trace") {
		t.Error("unexpected new SSE for legacy client")
	}
}

func TestCitationNamespacesAndIsolation(t *testing.T) {
	// The third *internal* citation is a reference, but the third item shown
	// to the operator can be a different alert. Neither ID is an array offset.
	doc := dto.EvidenceItemDTO{ID: "kb-pool", SourceType: "knowledge", Content: "connection pools", Metadata: map[string]any{
		"source_internal_id": "doc-ref", "citation_id": "E3", "project_id": "commerce",
	}}
	metric := dto.EvidenceItemDTO{ID: "metric-id", SourceType: "metrics", SourceName: "mock-metrics", Content: "metric", Metadata: map[string]any{"citation_id": "E1", "service": "payment"}}
	alert := dto.EvidenceItemDTO{ID: "alert-id", SourceType: "alerts", SourceName: "mock-alerts", Content: "alert", Metadata: map[string]any{"citation_id": "E6", "service": "payment"}}
	build := func(rows ...dto.EvidenceItemDTO) savedTurn {
		t.Helper()
		res := dto.MultiAgentResponse{Evidence: rows, ToolRuns: []dto.ToolRunDTO{
			{Tool: "search_knowledge", Success: true, EvidenceIDs: []string{"doc-ref", "kb-pool"}},
			{Tool: "query_alerts", Success: true, EvidenceIDs: []string{"alert-id"}},
		}, Metadata: map[string]any{"hypotheses": map[string]any{
			"items": []map[string]any{
				{"id": "H3", "title": "connection pool exhaustion", "status": "supported", "supporting_evidence": []string{"E3", "E3"}},
				{"id": "H5", "title": "deployment regression", "status": "supported", "supporting_evidence": []string{"E1", "E6"}},
				{"id": "H8", "title": "database failure", "status": "supported", "supporting_evidence": []string{"E404"}},
			},
		}}}
		raw, err := json.Marshal(res)
		if err != nil {
			t.Fatal(err)
		}
		return savedTurn{Project: "commerce", Service: "payment", Response: raw}
	}
	got := agentProjection(build(metric, doc, alert))
	if got.Check() != nil || len(got.Hypotheses) != 2 || strings.Join(got.Hypotheses[0].Refs, ",") != "E2" || strings.Join(got.Hypotheses[1].Refs, ",") != "E1,E3" || got.Hypotheses[1].State == "supported" {
		t.Fatalf("misleading hypothesis projection: %+v", got.Hypotheses)
	}
	if len(got.Steps) != 2 || strings.Join(got.Steps[0].Refs, ",") != "E2" || strings.Join(got.Steps[1].Refs, ",") != "E3" {
		t.Fatalf("tool references: %+v", got.Steps)
	}
	for _, rows := range [][]dto.EvidenceItemDTO{{metric, doc, doc, alert}, {metric, alert}} {
		projected := agentProjection(build(rows...))
		if len(projected.Steps[0].Refs) != 0 || len(projected.Hypotheses) != 1 || projected.Hypotheses[0].ID != "H5" {
			t.Errorf("missing/ambiguous knowledge created an edge: %+v", projected.Hypotheses)
		}
	}
	another := doc
	another.Metadata = map[string]any{"project_id": "messaging", "citation_id": "E3", "service": "message-worker", "source_internal_id": "doc-ref"}
	other := agentProjection(build(metric, another, alert))
	if len(other.Evidence) != 2 || len(other.Steps[0].Refs) > 0 || len(other.Hypotheses) != 1 || other.Check() != nil {
		t.Fatal("cross-project source escaped")
	}
	clash := alert
	clash.Metadata = map[string]any{"citation_id": "E3", "service": "payment"}
	for _, claim := range agentProjection(build(metric, doc, clash)).Hypotheses {
		if claim.ID == "H3" || len(claim.Refs) > 1 || claim.State == "supported" {
			t.Error("ambiguous citation accepted")
		}
	}
}
