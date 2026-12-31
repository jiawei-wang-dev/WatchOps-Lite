package handler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/memory/session"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/transport/http/dto"
)

func studioRouter(t *testing.T) *gin.Engine {
	db, err := session.OpenArchive(filepath.Join(t.TempDir(), "thread.db"), 8)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	r := gin.New()
	api := r.Group("/api/v1")
	MountArchive(api, db, nil)
	api.POST("/chat/stream", func(c *gin.Context) { c.Status(http.StatusTeapot) })
	return r
}
func TestStudioLifecycle(t *testing.T) {
	app := studioRouter(t)
	project, service, ref := "commerce", "payment", ""
	const id = "wo-lifecycle"
	const path = "studio/investigations/" + id
	const turn = `{"selection":{"kind":"sample","span":30,"point":22},"revision":0,"question":"private-question 对比错误率"}`
	req := func(method, s, b string, status int) []byte {
		t.Helper()
		r := httptest.NewRequest(method, "/api/v1/"+s, strings.NewReader(b))
		r.Header.Set("X-WatchOps-Client", "workspace")
		r.Header.Set("X-WatchOps-Project", project)
		r.Header.Set("X-WatchOps-Service", service)
		r.Header.Set("X-WatchOps-Reference", ref)
		r.Header.Set("X-WatchOps-Revision", "1")
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		if w.Code != status || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s: %d want %d", method, s, w.Code, status)
		}
		return w.Body.Bytes()
	}
	req("POST", path+"/turn", turn+"{}", 400)
	req("POST", path+"/turn", strings.Replace(turn, "revision", "bad_key", 1), 400)
	req("POST", path+"/turn", turn, 201)
	req("POST", path+"/turn", turn, 409)
	req("POST", "chat/stream", `{"session_id":"wo-lifecycle","message":"logs"}`, 409)
	next := strings.Replace(turn, "revision\":0", "revision\":1", 1)
	req("POST", path+"/turn", strings.Replace(next, "22", "21", 1), 409)
	req("POST", path+"/turn", next, 201)
	req("POST", path+"/1/review", `{"revision":0,"verdicts":{"wrong":"accepted"}}`, 400)
	const review = `{"revision":0,"verdicts":{"cpu":"rejected"},"rating":1,"note":"private-note"}`
	req("POST", path+"/1/review", "null", 400)
	req("POST", path+"/1/review", review, 200)
	req("POST", path+"/1/review", review, 409)
	req("POST", path+"/3/review", review, 404)
	var publication struct {
		Reference string `json:"reference"`
	}
	b := req("POST", path+"/1/share", "", 201)
	if err := json.Unmarshal(b, &publication); err != nil || !shareRef.MatchString(publication.Reference) {
		t.Fatal("invalid share")
	}
	ref = publication.Reference
	doc := req("POST", "studio/shared", "", 200)
	if bytes.Contains(doc, []byte("private-")) || bytes.Contains(doc, []byte(id)) || !bytes.Contains(doc, []byte("654 ms")) {
		t.Fatal("unexpected export")
	}
	for _, wrong := range [][2]string{{"messaging", "message-worker"}, {"commerce", "orders"}, {"messaging", "payment"}, {"general", ""}} {
		project, service = wrong[0], wrong[1]
		req("GET", path, "", 404)
		req("POST", path+"/turn", turn, 404)
		req("POST", path+"/1/review", review, 404)
		req("POST", "studio/shared", "", 404)
		req("DELETE", path+"/1/share", "", 404)
		req("DELETE", "conversations/"+id, "", 404)
	}
	project, service = "commerce", "payment"
	req("DELETE", path+"/1/share", "", 204)
	req("POST", "studio/shared", "", 404)
	view := req("GET", path, "", 200)
	if !bytes.Contains(view, []byte("private-note")) || bytes.Count(view, []byte("private-question")) != 2 {
		t.Fatal("incorrect turn history")
	}
	req("POST", "conversations/wo-01234567/import", `[{"report":{"source":"simulation"},"id":"wo-01234567","index":1,"project":"commerce","service":"payment","question":"x","error":"test"}]`, 400)
	req("DELETE", "conversations/"+id, "", 204)
	req("GET", path, "", 404)
	// Manually created services only have note-taking capability.
	project, service = "sandbox", "local-22222222-2222-2222-2222-222222222222"
	req("POST", path+"/turn", turn, 422)
	req("POST", path+"/turn", `{"question":"record","selection":{"kind":"manual"}}`, 201)
	req("POST", path+"/1/share", "", 422)
	req("POST", "chat/stream", `{"session_id":"wo-lifecycle","message":"recent logs"}`, 404)
}
func TestAgentEvidenceBoundaries(t *testing.T) {
	window := dto.TimeContext{From: "2026-01-01T09:00:00Z", To: "2026-01-01T09:05:00Z"}
	item := dto.EvidenceItemDTO{ID: "log1", SourceType: "logs", SourceName: "log-api", Content: "not-a-secret", TimeRange: &window, Metadata: map[string]any{"service": "payment", "project_id": "commerce"}}
	diag := map[string]any{"evidence_refs": []map[string]any{{"id": "log1", "can_confirm_current_fact": true, "type": "logs", "evidence_origin": "live", "data_status": "available"}}}
	turn := savedTurn{Window: window, Project: "commerce", Service: "payment"}
	render := func(rows ...dto.EvidenceItemDTO) string {
		b, err := json.Marshal(dto.MultiAgentResponse{Evidence: rows, Metadata: map[string]any{"final_diagnosis": diag}})
		if err != nil {
			t.Fatal(err)
		}
		turn.Response = b
		r := agentProjection(turn)
		if r.Check() != nil {
			t.Fatal("invalid refs")
		}
		return r.Source
	}
	if render(item) != "observations" {
		t.Fatal("valid live observation lost")
	}
	if render(item, item) == "observations" {
		t.Fatal("ambiguous observation")
	}
	modified := item
	modified.TimeRange = &dto.TimeContext{From: "2026-01-01T08:57:00Z", To: window.To}
	if render(modified) == "observations" {
		t.Error("partial overlap treated as exact")
	}
	item.Metadata["service"] = "orders"
	if render(item) == "observations" {
		t.Fatal("foreign service")
	}
	item.Metadata["service"] = "payment"
	item.Metadata["project_id"] = "messaging"
	if render(item) == "observations" {
		t.Fatal("foreign project")
	}
	item.Metadata["project_id"] = "commerce"
	item.Metadata["mode"] = "mock"
	if render(item) != "mock" {
		t.Fatal("sample not marked")
	}
	delete(item.Metadata, "mode")
	item.Metadata["data_status"] = "unavailable"
	if render(item) == "observations" {
		t.Error("missing data classified as live")
	}
	delete(item.Metadata, "data_status")
	item.SourceType = "knowledge"
	if render(item) == "observations" {
		t.Fatal("knowledge claimed as a live observation")
	}
}
