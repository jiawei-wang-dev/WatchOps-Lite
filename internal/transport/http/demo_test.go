package httptransport

import (
	"bytes"
	"net/http/httptest"
	"strings"
	"testing"

	webui "github.com/jiawei-wang-dev/WatchOps-Lite/web"
)

func TestOfflineDemoSeparateFromConsole(t *testing.T) {
	router := newTestRouter(t)
	get := func(url string, want int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("GET", url, nil))
		if w.Code != want {
			t.Fatalf("%s: %d", url, w.Code)
		}
		return w
	}
	home := get("/", 200).Body.String()
	if !strings.Contains(home, "/web/app.js") || !strings.Contains(home, `href="/demo"`) {
		t.Fatal("console or demo link missing")
	}
	demo := get("/demo", 200)
	if !bytes.Equal(demo.Body.Bytes(), webui.Demo) || !strings.Contains(demo.Header().Get("Content-Type"), "text/html") || !strings.Contains(demo.Body.String(), "离线演示") {
		t.Fatal("missing offline workspace")
	}
	if !strings.Contains(demo.Header().Get("Content-Security-Policy"), "connect-src 'none'") {
		t.Fatal("demo should have no API access")
	}
	get("/web/demo.html", 404)
	get("/healthz", 200)
}
