package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestReadOnlyBridgeBoundaries(t *testing.T) {
	var reads, redirects atomic.Int32
	dst := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { redirects.Add(1) }))
	defer dst.Close()
	local := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reads.Add(1)
		if r.Header.Get("X-WatchOps-Client") != "workspace" {
			t.Error("missing client marker")
		}
		switch r.URL.Path {
		case "/api/v1/studio/targets":
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"projects":[{"id":"commerce"},{"id":"other"}],"services":[{"id":"payment","project":"commerce"},{"id":"orders","project":"other"}]}`)
		case "/api/v1/studio/capture":
			if r.Method != http.MethodPost {
				t.Error("capture should be a bounded read")
			}
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"project":"other","service":"payment","report":{"source":"simulation"}}`)
		case "/api/v1/studio/shared":
			if r.Header.Get("X-WatchOps-Reference") == "" || r.URL.RawQuery != "" {
				t.Error("reference must only travel in header")
			}
			http.Redirect(w, r, dst.URL, 307)
		default:
			t.Error("unexpected read")
		}
	}))
	defer local.Close()
	for _, bad := range []int{0, -1, 65536} {
		if _, err := newBridge(bad, ""); err == nil {
			t.Fatal("invalid port")
		}
	}
	b, err := newBridge(4821, "commerce")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(b.base, "http://127.0.0.1:4821/") || b.http.Transport.(*http.Transport).Proxy != nil {
		t.Fatal("unexpected transport")
	}
	b.base = local.URL + "/api/v1/"
	ctx := context.Background()
	var row Values
	if !errors.Is(b.read(ctx, "conversations", nil, nil, &row), scopeErr) {
		t.Fatal("private endpoint")
	}
	if _, err := b.sample(ctx, Sample{Scope: Scope{"other", "payment"}}); !errors.Is(err, scopeErr) {
		t.Fatal("project scope")
	}
	high := 55
	if _, err := b.sample(ctx, Sample{Scope: Scope{"commerce", "payment"}, Point: &high}); err == nil {
		t.Fatal("point past end")
	}
	if _, err := b.inspect(ctx, Handoff{Scope{"commerce", "payment"}, "bad"}); !errors.Is(err, scopeErr) {
		t.Fatal("bad reference")
	}
	if reads.Load() != 0 {
		t.Fatal("request made before validation")
	}
	c, err := b.targets(ctx)
	if err != nil || len(c.Projects) != 1 || len(c.Services) != 1 {
		t.Fatal("missing project filter", err)
	}
	if _, err = b.sample(ctx, Sample{Scope: Scope{"commerce", "payment"}}); !errors.Is(err, scopeErr) {
		t.Fatal("foreign response")
	}
	if _, err = b.inspect(ctx, Handoff{Scope{"commerce", "payment"}, "woi_" + strings.Repeat("a", 48)}); !errors.Is(err, localErr) {
		t.Fatal("accepted redirect")
	}
	if redirects.Load() != 0 || reads.Load() != 3 {
		t.Fatal("followed redirect or retried")
	}
}
