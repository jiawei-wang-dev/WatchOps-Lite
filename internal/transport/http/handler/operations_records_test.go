package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/operations"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/config"
)

func TestOperationsRecordAPI(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[{"metric":{},"value":[1794820000,"1"]}]}}`))
	}))
	defer backend.Close()
	dir := t.TempDir()
	service, err := operations.New(map[string]config.OperationsTarget{"relayim": {
		PrometheusURL: backend.URL, InvestigationDir: dir, LogFile: filepath.Join(dir, "absent.json"),
	}})
	if err != nil {
		t.Fatal(err)
	}
	a := OperationsAPI{Service: service}
	router := gin.New()
	router.POST("/records", a.Create)
	router.GET("/records", a.List)
	router.GET("/records/:id", a.Get)
	router.PATCH("/records/:id", a.Review)
	router.GET("/records/:id/export", a.Export)
	request := func(method, path, body string, expected int) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(rec, req)
		if rec.Code != expected {
			t.Fatalf("%s %s: %d %s", method, path, rec.Code, rec.Body)
		}
		return rec
	}
	now := time.Now().UTC()
	body, _ := json.Marshal(operations.InvestigationRequest{SystemID: "relayim", Service: "message-worker",
		From: now.Add(-time.Minute), To: now, Symptom: "SendAck 后接收方未收到消息"})
	for _, suffix := range []string{"{}", "!", strings.Repeat(" ", 16385)} {
		request("POST", "/records", string(body)+suffix, 400)
	}
	if list, err := service.Records().List(); err != nil || len(list) != 0 {
		t.Fatal("invalid create persisted", err)
	}
	rec := request("POST", "/records", string(body)+" \n", 201)
	var record operations.Investigation
	if err := json.Unmarshal(rec.Body.Bytes(), &record); err != nil {
		t.Fatal(err)
	}
	if record.ID == "" || len(record.Evidence) != 10 || record.Logs.Status != "unavailable" {
		t.Fatalf("%+v", record)
	}
	path := "/records/" + record.ID
	request("GET", path, "", 200)
	for _, bad := range []string{`{"version":1,"status":"closed"}{}`, `{"version":1,"status":"closed","unknown":1}`, `{"version":1,"status":"closed"}` + strings.Repeat(" ", 16385)} {
		request("PATCH", path, bad, 400)
	}
	if saved, err := service.Records().Get(record.ID); err != nil || saved.Version != 1 {
		t.Fatal("invalid review persisted", err)
	}
	request("GET", "/records", "", 200)
	export := request("GET", path+"/export", "", 200)
	if !strings.Contains(export.Header().Get("Content-Disposition"), record.ID) ||
		!strings.Contains(export.Body.String(), "watchops-evidence-v1") {
		t.Fatal("missing evidence export", export.Body)
	}
	request("PATCH", path, `{"version":1,"status":"reviewed","notes":"人工确认，仅更新复核"}`, 200)
	request("PATCH", path, `{"version":1,"status":"closed","notes":"stale update"}`, 409)
	request("PATCH", path, `{"version":2,"status":"invalid"}`, 400)
	request("POST", "/records", `{"system_id":"unknown","symptom":"test"}`, 400)
	request("POST", "/records", `{"unexpected":true}`, 400)
	request("GET", "/records/not-a-record", "", 404)
	updated, _ := service.Records().Get(record.ID)
	if updated.Version != 2 || updated.Conclusion != record.Conclusion || len(updated.Evidence) != len(record.Evidence) {
		t.Fatal("review changed original investigation", updated)
	}
}

func TestArchivedExportIntegrity(t *testing.T) {
	cwd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	defer os.Chdir(cwd)
	if err := os.MkdirAll("data/experiments", 0700); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	data, _ := json.MarshalIndent(map[string]any{"fault_snapshot": map[string]any{"body": operations.Snapshot{
		SystemID: "relayim", Service: "message-worker", From: now.Add(-time.Minute), To: now,
	}}}, "", "  ")
	file := "data/experiments/relayim-fixture.json"
	if err := os.WriteFile(file, data, 0600); err != nil {
		t.Fatal(err)
	}
	service, err := operations.New(map[string]config.OperationsTarget{"relayim": {
		PrometheusURL: "http://127.0.0.1:1", InvestigationDir: filepath.Join(dir, "records"), LogFile: "absent.json",
	}})
	if err != nil {
		t.Fatal(err)
	}
	record, err := service.Investigate(context.Background(), operations.InvestigationRequest{
		SystemID: "relayim", Service: "message-worker", ReportID: "relayim-fixture", Stage: "fault", Symptom: "frozen replay",
	})
	if err != nil {
		t.Fatal(err)
	}
	a := OperationsAPI{Service: service}
	router := gin.New()
	router.GET("/records/:id/export", a.Export)
	router.GET("/reports/:id", a.Report)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest("GET", "/records/"+record.ID+"/export", nil))
	var pack struct {
		Raw string `json:"experiment_raw_json"`
	}
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &pack) != nil {
		t.Fatal(rec.Code, rec.Body)
	}
	digest := sha256.Sum256([]byte(pack.Raw))
	if pack.Raw != string(data) || hex.EncodeToString(digest[:]) != record.ReportSHA256 {
		t.Fatal("export cannot independently verify exact original bytes")
	}
	download := httptest.NewRecorder()
	router.ServeHTTP(download, httptest.NewRequest("GET", "/reports/relayim-fixture?download=true", nil))
	if download.Code != 200 || download.Body.String() != string(data) {
		t.Fatal(download.Body)
	}
	if err := os.WriteFile(file, append(data, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
	changed := httptest.NewRecorder()
	router.ServeHTTP(changed, httptest.NewRequest("GET", "/records/"+record.ID+"/export", nil))
	if changed.Code != 409 {
		t.Fatal("changed archive was silently exported", changed.Code)
	}
}
