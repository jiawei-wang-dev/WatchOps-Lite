package httptransport

import (
	"encoding/json"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/eval/harness"
)

func TestCatalog(t *testing.T) {
	router := newTestRouter(t)
	get := httptest.NewRecorder()
	router.ServeHTTP(get, httptest.NewRequest("GET", "/api/v1/catalog", nil))
	var dataset struct {
		Examples  []example
		Documents map[string]string
	}
	if json.Unmarshal(get.Body.Bytes(), &dataset) != nil || len(dataset.Examples) != 3 || len(dataset.Documents) != 4 {
		t.Fatal("missing fixtures")
	}
	for _, s := range dataset.Examples {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/catalog/"+s.ID+"/run", nil))
		var out harness.ConsoleRun
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &out) != nil || out.ID != s.ID || len(out.Tools) == 0 || len(out.Evidence) == 0 {
			t.Fatal(w.Body.String())
		}
		if len(out.Unexpected)+len(out.Missing) != 0 || !slices.Contains(out.Guides, s.Guides[0].ID) {
			t.Fatalf("unexpected tool path or retrieval for %s", s.ID)
		}
		expected := map[string]string{"orders": "pool exhausted", "checkout": "2.8 seconds", "payment": "5.2%"}
		if !strings.Contains(w.Body.String(), expected[s.Project]) {
			t.Fatal("missing evidence", s.Project)
		}
		for _, other := range dataset.Examples {
			if other.Project != s.Project && slices.Contains(out.Guides, other.Guides[0].ID) {
				t.Error("cross-project retrieval")
			}
		}
	}
	for path, status := range map[string]int{"other/run": 404, "database-connection-errors/run?q=x": 400, "database-connection-errors/run": 400} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/catalog/"+path, strings.NewReader("{}")))
		if w.Code != status {
			t.Fatal(w.Code)
		}
	}
}
