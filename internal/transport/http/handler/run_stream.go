package handler

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/studio"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/observability"
)

// Explicit opt-in keeps JSON capture, MCP and older SSE contracts unchanged.
func tracingRequested(c *gin.Context) bool {
	return c.GetHeader("X-WatchOps-Client") == "workspace" && c.GetHeader("X-WatchOps-Trace") == "1"
}

// Captures are synchronous Go checks. Only emit real checkpoints, without
// delays. The saved evidence becomes available after the SQLite commit.
type captureStream struct {
	c       *gin.Context
	run     *observability.Investigation
	turn    *savedTurn
	failed  bool
	started bool
}

func startCapture(ctx context.Context, c *gin.Context, t *savedTurn) (context.Context, *captureStream) {
	out := &captureStream{c: c, turn: t}
	if tracingRequested(c) && t.Mode != "manual" {
		ctx, out.run = observability.BeginInvestigation(ctx, "watchops."+t.Mode)
		t.Stream = strings.Contains(c.GetHeader("Accept"), "text/event-stream")
	}
	return ctx, out
}

func (s *captureStream) write(kind string, payload any) {
	if !s.turn.Stream || s.failed {
		return
	}
	if !s.started {
		s.c.Header("Content-Type", "text/event-stream; charset=utf-8")
		s.c.Header("X-Accel-Buffering", "no")
		s.c.Header("Cache-Control", "no-store")
		s.started = true
	}
	if delta := s.run.Changes(); delta != nil {
		if writeSSE(s.c.Writer, s.c.Writer, "watchops_trace", delta) != nil {
			s.failed = true
			return
		}
	}
	s.failed = writeSSE(s.c.Writer, s.c.Writer, kind, payload) != nil
}

func (s *captureStream) step(step studio.Step) {
	raw, _ := json.Marshal(step)
	s.turn.Events = append(s.turn.Events, savedEvent{Type: "inspection_step", Data: raw, Received: time.Now().UTC()})
	s.write("inspection_step", step)
}
func (s *captureStream) fail(err error) {
	if s.started {
		s.write("archive_failed", gin.H{"message": "Conversation not saved"})
		return
	}
	archiveError(s.c, err)
}
