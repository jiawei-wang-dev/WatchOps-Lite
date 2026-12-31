package httptransport

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/operations"
)

func TestReplayEmbeddedConsole(t *testing.T) {
	old, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err = os.Chdir("../../.."); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.Chdir(old); err != nil {
			t.Error(err)
		}
	})
	router := newTestRouter(t)
	get := func(url string) []byte {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, url, nil))
		if w.Code != 200 {
			t.Fatalf("%s: %d", url, w.Code)
		}
		return w.Body.Bytes()
	}
	index := get("/")
	for _, url := range []string{"/web/workbench.css", "/web/workbench.js"} {
		if !bytes.Contains(index, []byte(url)) || len(get(url)) == 0 {
			t.Fatal(url)
		}
	}
	payload := get("/api/v1/operations/replay")
	var runs []operations.ReplayRun
	if json.Unmarshal(payload, &runs) != nil || len(runs) != 4 || runs[2].Data == nil || runs[3].Data == nil {
		t.Fatal("unexpected replay")
	}
	if !bytes.Equal(payload, bytes.TrimSpace(get("/web/replay.json"))) {
		t.Fatal("embedded snapshot does not match the verified replay")
	}
}

func TestAnalysisWithoutTargets(t *testing.T) {
	router := newTestRouter(t)
	for _, tc := range []struct {
		query, body string
		code        int
	}{{"", "", 200}, {"?source=snapshot", "", 200}, {"?source=live", "", 400}, {"", "{}", 400}} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/v1/operations/replay/analyze"+tc.query, bytes.NewBufferString(tc.body)))
		if w.Code != tc.code || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal(w.Code, w.Body.String())
		}
		if tc.code != 200 {
			continue
		}
		var report operations.ArchiveAnalysis
		if json.Unmarshal(w.Body.Bytes(), &report) != nil || report.Source != "snapshot" || report.Mode != "deterministic" || report.Verification != "passed" {
			t.Fatal("failed embedded case")
		}
		for _, bad := range []string{"message_id", "event_id", "stream_commands", "received_frames", "token", "session", "trace_id", "payload", "/Users/"} {
			if bytes.Contains(w.Body.Bytes(), []byte(bad)) {
				t.Fatal(bad)
			}
		}
	}
}
