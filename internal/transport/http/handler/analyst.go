package handler

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/studio"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/memory/session"
)

// An available model is never a request to use it. Require an explicit mode,
// same-origin browser action and the loopback listener. No cross-origin access.
func modelRequest(c *gin.Context, a *studio.Analyst, q string, allowed bool) (*studio.Analyst, bool) {
	if c.GetHeader("X-WatchOps-Analysis") == "" {
		return nil, true
	}
	host, _, err := net.SplitHostPort(c.Request.Host)
	if err != nil || host != "127.0.0.1" || c.Request.Method != http.MethodPost ||
		c.GetHeader("Origin") != "http://"+c.Request.Host || c.GetHeader("Sec-Fetch-Site") != "same-origin" ||
		c.GetHeader("X-WatchOps-Client") != "workspace" || !allowed || c.GetHeader("X-WatchOps-Analysis") != studio.ModelAlias {
		c.AbortWithStatus(http.StatusForbidden)
		return nil, false
	}
	if !a.Ready() {
		c.AbortWithStatus(http.StatusServiceUnavailable)
		return nil, false
	}
	if !studio.AllowedQuestion(q) {
		c.AbortWithStatus(http.StatusUnprocessableEntity)
		return nil, false
	}
	return a, true
}

// Only consecutive, successfully interpreted turns explicitly sent to the
// same model may be reused as context. Earlier local-only questions stay local.
func analyze(ctx context.Context, a *studio.Analyst, db *session.Archive, k session.Scope, t *savedTurn) error {
	if a == nil || t.Error != "" {
		return nil
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if !matches(t, k, t.Index) || t.Index < 1 {
		return session.ErrScope
	}
	history := []studio.Exchange{}
	if t.Index > 1 {
		rows, err := db.Read(ctx, k)
		if err != nil {
			return err
		}
		if len(rows) != t.Index-1 {
			return session.ErrStale
		}
		for i := len(rows) - 1; i >= 0 && len(history) < 2; i-- {
			var prev savedTurn
			if json.Unmarshal(rows[i], &prev) != nil || !matches(&prev, k, i+1) {
				return session.ErrScope
			}
			if prev.Analysis == nil || prev.Analysis.State != "ok" || prev.Analysis.Model != a.Model {
				break
			}
			history = append([]studio.Exchange{{Question: prev.Question, Reply: prev.Analysis.Text}}, history...)
		}
	}
	r := t.Report
	if r == nil {
		r = agentProjection(*t)
	}
	t.Analysis = a.Interpret(ctx, t.Question, history, r)
	if err := ctx.Err(); err != nil {
		return err
	}
	if t.Analysis != nil {
		data, _ := json.Marshal(map[string]string{"model": a.Model, "state": t.Analysis.State})
		t.Events = append(t.Events, savedEvent{"model_analysis", data, time.Now().UTC()})
	}
	return nil
}
