package observability

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"

	"go.opentelemetry.io/otel/attribute"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace"
)

func TestLocalInvestigationTree(t *testing.T) {
	ctx, rec := BeginInvestigation(context.Background(), "test.execute")
	child, a := StartSpan(ctx, "agent.tool_call", attribute.String("tool_name", "query_logs"), attribute.String("session_id", "private-value"))
	_, b := StartSpan(child, "runtime.execute")
	start := rec.Changes()
	if start == nil || len(start.Spans) != 3 || start.Spans[2].Parent != start.Spans[1].ID || start.Spans[1].Tool != "query_logs" || start.Spans[1].Parent != start.RootID || start.Spans[0].Parent != "" {
		t.Fatalf("bad parentage %+v", start)
	}
	if rec.Changes() != nil {
		t.Fatal("sent twice")
	}
	MarkError(b, "private-value")
	b.End()
	a.End()
	_, slow := StartSpan(ctx, "custom/private-value")
	end := rec.Finish(false)
	slow.End()
	if end.Spans[0].Status != "ok" || end.Spans[1].DurationNS <= 0 || end.Spans[2].Status != "error" || end.Spans[3].Status != "unfinished" {
		t.Fatalf("unfinished %+v", end)
	}
	if start.Spans[1].Status != "running" {
		t.Fatal("mutated sent snapshot")
	}
	data, _ := json.Marshal(end)
	if strings.Contains(string(data), "private-value") {
		t.Fatal("unexpected tracing attribute or error message")
	}
	if rec.Changes() == nil || rec.Changes() != nil {
		t.Fatal("deltas must drain")
	}
	if TraceID(child) != end.TraceID || TraceID(context.Background()) != "" {
		t.Fatal("trace context escaped")
	}
}
func TestRecorderRespectsSampledParent(t *testing.T) {
	export := tracetest.NewInMemoryExporter()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSyncer(export))
	defer provider.Shutdown(context.Background())
	ctx, parent := provider.Tracer("check").Start(context.Background(), "http.request")
	ctx, rec := BeginInvestigation(ctx, "watchops.single")
	_, child := StartSpan(ctx, "app.execute")
	child.End()
	got := rec.Finish(true)
	parent.End()
	if len(export.GetSpans()) != 3 || got.TraceID != parent.SpanContext().TraceID().String() || got.Spans[0].Parent != "" || got.Spans[0].Status != "error" {
		t.Fatalf("bad sampled trace %+v", got)
	}
	untrusted := trace.ContextWithRemoteSpanContext(context.Background(), parent.SpanContext())
	_, separate := BeginInvestigation(untrusted, "test.boundary")
	if separate.Finish(false).TraceID == got.TraceID {
		t.Fatal("untrusted unsampled context leaked")
	}
}
func TestConcurrentTurnIsolationAndLimit(t *testing.T) {
	var group sync.WaitGroup
	ids := make(chan string, 3)
	for _, label := range []string{"alpha", "bravo", "charlie"} {
		group.Add(1)
		go func() {
			defer group.Done()
			ctx, r := BeginInvestigation(context.Background(), "test.execute")
			var workers sync.WaitGroup
			for i := 0; i < 4; i++ {
				workers.Add(1)
				go func() {
					defer workers.Done()
					for j := 0; j < maxInvestigationSpans/4; j++ {
						_, span := StartSpan(ctx, label)
						span.End()
						if j%13 == 0 {
							_ = r.Changes()
						}
					}
				}()
			}
			workers.Wait()
			out := r.Finish(false)
			if len(out.Spans) != maxInvestigationSpans || out.Dropped != 1 {
				t.Error("recording not bounded")
			}
			for _, s := range out.Spans[1:] {
				if s.Parent != out.RootID || s.Name != label || s.Status != "ok" {
					t.Error("mixed recordings")
					break
				}
			}
			ids <- out.TraceID
		}()
	}
	group.Wait()
	close(ids)
	unique := map[string]bool{}
	for id := range ids {
		unique[id] = true
	}
	if len(unique) != 3 {
		t.Error("shared trace id")
	}
}
