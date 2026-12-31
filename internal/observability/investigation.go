package observability

import (
	"context"
	"regexp"
	"sync"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

// An investigation keeps one bounded projection of its own spans. There is
// deliberately no lookup by user-supplied trace ID and no global trace buffer.
// The existing sampled provider stays in control when OTLP is enabled. Without
// a sampled parent, only this context uses a local SDK with no exporter.
const maxInvestigationSpans = 384

var localTraces = sdktrace.NewTracerProvider()
var operationID = regexp.MustCompile(`^[A-Za-z][a-zA-Z_0-9.-]{0,95}$`)

type recordingKey struct{}

type RunSpan struct {
	ID         string `json:"id"`
	Parent     string `json:"parent,omitempty"`
	Name       string `json:"name"`
	StartNS    int64  `json:"startNs"`
	DurationNS int64  `json:"durationNs"`
	Status     string `json:"status"`
	Tool       string `json:"tool,omitempty"`
	Role       string `json:"role,omitempty"`
}

type RunTrace struct {
	TraceID string    `json:"traceId"`
	RootID  string    `json:"rootId"`
	Started time.Time `json:"started"`
	Spans   []RunSpan `json:"spans"`
	Dropped int       `json:"dropped,omitempty"`
}

type Investigation struct {
	mu     sync.Mutex
	tracer trace.Tracer
	root   trace.Span
	data   RunTrace
	dirty  []int
	closed bool
}

func BeginInvestigation(ctx context.Context, name string) (context.Context, *Investigation) {
	parent := trace.SpanFromContext(ctx)
	provider := parent.TracerProvider()
	var opts []trace.SpanStartOption
	if !parent.IsRecording() {
		provider = localTraces
		opts = append(opts, trace.WithNewRoot())
	}
	r := &Investigation{tracer: provider.Tracer(instrumentationName)}
	ctx = context.WithValue(ctx, recordingKey{}, r)
	ctx, r.root = r.start(ctx, name, nil, opts...)
	return ctx, r
}

type measuredSpan struct {
	trace.Span
	owner *Investigation
	read  sdktrace.ReadOnlySpan
	index int
	once  sync.Once
}

func (r *Investigation) start(ctx context.Context, name string, attrs []attribute.KeyValue, opts ...trace.SpanStartOption) (context.Context, trace.Span) {
	if len(attrs) != 0 {
		opts = append(opts, trace.WithAttributes(attrs...))
	}
	child, sp := r.tracer.Start(ctx, name, opts...)
	ro, ok := sp.(sdktrace.ReadOnlySpan)
	if !ok || !sp.IsRecording() {
		return child, sp
	}
	sc := sp.SpanContext()
	started := ro.StartTime()
	item := RunSpan{ID: sc.SpanID().String(), Name: name, Status: "running"}
	if !operationID.MatchString(name) {
		item.Name = "operation"
	}
	if parent := ro.Parent(); parent.IsValid() {
		item.Parent = parent.SpanID().String()
	}
	// No prompts, raw attributes, status messages, logs or per-user identifiers.
	for _, attr := range attrs {
		val := attr.Value.AsString()
		if !operationID.MatchString(val) {
			continue
		}
		switch attr.Key {
		case "tool_name", "tool.name":
			item.Tool = val
		case "agent.role", "agent_role":
			item.Role = val
		}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return child, sp
	}
	n := len(r.data.Spans)
	if n == 0 {
		r.data.TraceID = sc.TraceID().String()
		r.data.RootID = item.ID
		r.data.Started = started.UTC()
		item.Parent = ""
	} else if sc.TraceID().String() != r.data.TraceID || n >= maxInvestigationSpans {
		r.data.Dropped++
		return child, sp
	}
	item.StartNS = started.UTC().Sub(r.data.Started).Nanoseconds()
	r.data.Spans = append(r.data.Spans, item)
	r.dirty = append(r.dirty, n)
	wrapper := &measuredSpan{Span: sp, owner: r, read: ro, index: n}
	return trace.ContextWithSpan(child, wrapper), wrapper
}

func (s *measuredSpan) End(options ...trace.SpanEndOption) {
	s.once.Do(func() {
		s.Span.End(options...)
		r := s.owner
		duration := s.read.EndTime().Sub(s.read.StartTime()).Nanoseconds()
		status := "ok"
		if s.read.Status().Code == codes.Error {
			status = "error"
		}
		r.mu.Lock()
		defer r.mu.Unlock()
		if !r.closed {
			r.data.Spans[s.index].DurationNS = duration
			r.data.Spans[s.index].Status = status
			r.dirty = append(r.dirty, s.index)
		}
	})
}

// Changes is drained by the request's serialized SSE writer, never by an
// instrumentation callback on a parallel worker. Slow clients can't race Gin.
func (r *Investigation) Changes() *RunTrace {
	if r == nil {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.dirty) == 0 {
		return nil
	}
	copy := r.data
	copy.Spans = make([]RunSpan, 0, len(r.dirty))
	var seen [maxInvestigationSpans]bool
	for _, i := range r.dirty {
		if !seen[i] {
			copy.Spans = append(copy.Spans, r.data.Spans[i])
			seen[i] = true
		}
	}
	r.dirty = r.dirty[:0]
	return &copy
}

// Finish freezes the trace before writing the turn to its scoped archive.
// A detached worker is marked incomplete, never credited with a fake duration.
func (r *Investigation) Finish(failed bool) *RunTrace {
	if r == nil {
		return nil
	}
	if failed {
		r.root.SetStatus(codes.Error, "")
	}
	r.root.End()
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.data.Spans) == 0 {
		return nil
	}
	if !r.closed {
		r.closed = true
		for i := range r.data.Spans {
			if r.data.Spans[i].Status == "running" {
				r.data.Spans[i].Status = "unfinished"
				r.dirty = append(r.dirty, i)
			}
		}
	}
	out := r.data
	out.Spans = append([]RunSpan(nil), r.data.Spans...)
	return &out
}
