package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/studio"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/memory/session"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/observability"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/transport/http/dto"
)

type turnKey struct{}
type savedEvent struct {
	Type     string          `json:"type"`
	Data     json.RawMessage `json:"data"`
	Received time.Time       `json:"receivedAt"`
}
type savedTurn struct {
	Trace    *observability.RunTrace `json:"trace,omitempty"`
	Analysis *studio.Interpretation  `json:"analysis,omitempty"`
	Report   *studio.Report          `json:"report,omitempty"`
	ID       string                  `json:"id"`
	Project  string                  `json:"project"`
	Service  string                  `json:"service"`
	Index    int                     `json:"index"`
	Question string                  `json:"question"`
	Error    string                  `json:"error"`
	Window   dto.TimeContext         `json:"window"`
	Fixed    *dto.TimeContext        `json:"fixed"`
	Minutes  int                     `json:"minutes"`
	Response json.RawMessage         `json:"response"`
	Events   []savedEvent            `json:"events"`
	Stream   bool                    `json:"stream"`
	Mode     string                  `json:"mode"`
	Start    time.Time               `json:"start"`
	End      time.Time               `json:"end"`
	Latency  int64                   `json:"latency"`
}
type recorder struct {
	run   *observability.Investigation
	db    *session.Archive
	bound *session.Bound
	turn  savedTurn
}

func recordEvent(ctx context.Context, kind string, data any) {
	r, _ := ctx.Value(turnKey{}).(*recorder)
	if r == nil {
		return
	}
	raw, err := json.Marshal(data)
	if err != nil {
		return
	}
	r.turn.Events = append(r.turn.Events, savedEvent{kind, raw, time.Now().UTC()})
	if kind == "final_answer" {
		r.turn.Response = raw
	}
	if kind == "workflow_failed" || kind == "multi_agent_failed" {
		var e struct{ Message string }
		_ = json.Unmarshal(raw, &e)
		r.turn.Error = e.Message
		if r.turn.Error == "" {
			r.turn.Error = "Execution failed"
		}
	}
}
func (r *recorder) save(ctx context.Context) error {
	r.turn.Trace = r.run.Finish(r.turn.Error != "")
	r.turn.End = time.Now().UTC()
	r.turn.Latency = r.turn.End.Sub(r.turn.Start).Milliseconds()
	if r.turn.Error != "" {
		r.turn.Response = nil
	}
	if r.turn.Response == nil && r.turn.Error == "" {
		return errors.New("incomplete turn")
	}
	raw, err := json.Marshal(r.turn)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return r.db.Commit(ctx, r.bound, r.turn.Question, []json.RawMessage{raw}, r.turn.Error != "")
}
func respondAndArchive(c *gin.Context, data any) {
	if r, _ := c.Request.Context().Value(turnKey{}).(*recorder); r != nil {
		r.turn.Response, _ = json.Marshal(data)
		if err := r.save(c.Request.Context()); err != nil {
			archiveError(c, err)
			return
		}
	}
	c.JSON(http.StatusOK, data)
}

var sessionName = regexp.MustCompile(`^wo-[a-zA-Z0-9_-]{8,90}$`)

var localName = regexp.MustCompile(`^local-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func localScope(p, s string) bool {
	if !localName.MatchString(s) {
		return false
	}
	if localName.MatchString(p) {
		return true
	}
	for _, proj := range studio.Projects() {
		if proj.ID == p {
			return true
		}
	}
	return false
}
func archiveScope(c *gin.Context, id string) (session.Scope, bool) {
	p, s := c.GetHeader("X-WatchOps-Project"), c.GetHeader("X-WatchOps-Service")
	if p == "general" && s == "" {
		p = ""
	} else if p == "" || (!studio.Supports(p, s, "agent") && !localScope(p, s)) {
		return session.Scope{}, false
	}
	return session.Scope{Project: p, Service: s, Session: id}, sessionName.MatchString(id)
}
func archiveError(c *gin.Context, err error) {
	code, msg := 503, "Conversation storage unavailable"
	if errors.Is(err, session.ErrScope) {
		code, msg = 404, "Conversation not found"
	}
	if errors.Is(err, session.ErrStale) {
		code, msg = 409, "会话已更新，请从历史重新打开"
	}
	c.AbortWithStatusJSON(code, gin.H{"error": gin.H{"message": msg}})
}
func MountArchive(api *gin.RouterGroup, db *session.Archive, analyst *studio.Analyst) {
	mountStudio(api, db, analyst)
	group := api.Group("/conversations")
	group.Use(func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		if c.GetHeader("X-WatchOps-Project") == "" {
			archiveError(c, session.ErrScope)
			return
		}
		c.Next()
	})
	group.GET("", func(c *gin.Context) {
		p := c.GetHeader("X-WatchOps-Project")
		if p == "general" {
			p = ""
		}
		rows, err := db.List(c.Request.Context(), p)
		if err != nil {
			archiveError(c, err)
			return
		}
		c.JSON(200, rows)
	})
	group.GET("/:id", func(c *gin.Context) {
		k, ok := archiveScope(c, c.Param("id"))
		if !ok {
			archiveError(c, session.ErrScope)
			return
		}
		rows, err := db.Read(c.Request.Context(), k)
		if err != nil {
			archiveError(c, err)
			return
		}
		c.JSON(200, rows)
	})
	group.DELETE("/:id", func(c *gin.Context) {
		k, ok := archiveScope(c, c.Param("id"))
		if !ok {
			archiveError(c, session.ErrScope)
			return
		}
		if err := db.Delete(c.Request.Context(), k); err != nil {
			archiveError(c, err)
			return
		}
		c.Status(204)
	})
	group.POST("/:id/import", func(c *gin.Context) { importArchive(c, db) })
	api.Use(func(c *gin.Context) {
		path := c.FullPath()
		if !strings.HasPrefix(path, "/api/v1/chat") || c.GetHeader("X-WatchOps-Project") == "" {
			c.Next()
			return
		}
		c.Header("Cache-Control", "no-store")
		ctx := c.Request.Context()
		if path == "/api/v1/chat/history" {
			k, ok := archiveScope(c, c.Query("session_id"))
			if !ok {
				archiveError(c, session.ErrScope)
				return
			}
			if c.Request.Method == "DELETE" {
				if err := db.Delete(ctx, k); err != nil {
					archiveError(c, err)
					return
				}
				c.JSON(200, gin.H{"cleared": true})
				return
			}
			ctx, _, err := db.Bind(ctx, k, -1)
			if err != nil {
				archiveError(c, err)
				return
			}
			c.Request = c.Request.WithContext(ctx)
			c.Next()
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20))
		var req dto.ChatRequest
		if err != nil || json.Unmarshal(body, &req) != nil || strings.TrimSpace(req.Message) == "" {
			c.AbortWithStatus(400)
			return
		}
		c.Request.Body = io.NopCloser(bytes.NewReader(body))
		k, ok := archiveScope(c, req.SessionID)
		if !ok {
			archiveError(c, session.ErrScope)
			return
		}
		revision, err := strconv.Atoi(c.GetHeader("X-WatchOps-Revision"))
		if err != nil || revision < 0 {
			c.AbortWithStatus(400)
			return
		}
		if localScope(k.Project, k.Service) {
			archiveError(c, session.ErrScope)
			return
		}
		receive, allow := modelRequest(c, analyst, req.Message, path == "/api/v1/chat/stream")
		if !allow {
			return
		}
		ctx, b, err := db.Bind(ctx, k, revision)
		if err != nil {
			archiveError(c, err)
			return
		}
		if revision > 0 {
			rows, err := db.Read(ctx, k)
			if err != nil {
				archiveError(c, err)
				return
			}
			var first savedTurn
			if json.Unmarshal(rows[0], &first) != nil || first.Report != nil {
				archiveError(c, session.ErrStale)
				return
			}
		}
		r := &recorder{db: db, bound: b, turn: savedTurn{Project: k.Project, Service: k.Service, ID: k.Session, Index: revision + 1, Question: req.Message, Window: req.TimeContext, Start: time.Now().UTC(), Mode: "single", Stream: strings.HasSuffix(path, "/stream"), Events: []savedEvent{}}}
		if strings.Contains(path, "multi-agent") {
			r.turn.Mode = "multi"
		}
		if c.GetHeader("X-WatchOps-Fixed") == "1" {
			r.turn.Fixed = &r.turn.Window
		}
		r.turn.Minutes, _ = strconv.Atoi(c.GetHeader("X-WatchOps-Minutes"))
		if r.turn.Stream && tracingRequested(c) {
			ctx, r.run = observability.BeginInvestigation(ctx, "watchops."+r.turn.Mode)
			defer func() {
				if r.turn.Trace == nil {
					r.run.Finish(true)
				}
			}()
		}
		c.Request = c.Request.WithContext(context.WithValue(ctx, turnKey{}, r))
		c.Next()
		if r.turn.Stream && c.Writer.Status() == 200 {
			if receive != nil && r.turn.Response != nil && r.turn.Error == "" {
				if ctx.Err() != nil {
					return
				}
				if writeSSE(c.Writer, c.Writer, "analysis_started", gin.H{"model": receive.Model}) != nil {
					return
				}
				modelCtx, span := observability.StartSpan(ctx, "studio.analysis")
				err := analyze(modelCtx, receive, db, k, &r.turn)
				if err != nil || r.turn.Analysis == nil || r.turn.Analysis.State != "ok" {
					observability.MarkError(span, "model unavailable")
				}
				span.End()
				if err != nil {
					if ctx.Err() == nil {
						_ = writeSSE(c.Writer, c.Writer, "archive_failed", gin.H{"message": "Conversation not saved"})
					}
					return
				}
			}
			if err := r.save(ctx); err != nil {
				_ = writeSSE(c.Writer, c.Writer, "archive_failed", gin.H{"message": "Conversation not saved"})
			} else if r.run != nil && ctx.Err() == nil {
				if delta := r.run.Changes(); delta != nil {
					_ = writeSSE(c.Writer, c.Writer, "watchops_trace", delta)
				}
			}
		}
	})
}

func importArchive(c *gin.Context, db *session.Archive) {
	k, ok := archiveScope(c, c.Param("id"))
	if !ok {
		archiveError(c, session.ErrScope)
		return
	}
	var rows []savedTurn
	dec := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 32<<20))
	if dec.Decode(&rows) != nil || dec.Decode(new(any)) != io.EOF || len(rows) == 0 {
		c.AbortWithStatus(400)
		return
	}
	ctx, b, err := db.Bind(c.Request.Context(), k, 0)
	if err != nil {
		archiveError(c, err)
		return
	}
	raw := make([]json.RawMessage, len(rows))
	for i, r := range rows {
		var res dto.ChatResponse
		if r.Trace != nil || r.Analysis != nil || r.Report != nil || localScope(k.Project, k.Service) || r.ID != k.Session || r.Project != k.Project || r.Service != k.Service || r.Index != i+1 || strings.TrimSpace(r.Question) == "" {
			c.AbortWithStatus(400)
			return
		}
		if r.Error == "" {
			if json.Unmarshal(r.Response, &res) != nil || res.SessionID != r.ID || res.RequestID == "" {
				c.AbortWithStatus(400)
				return
			}
			var answer, svc string
			if len(res.Answer.Conclusion) > 0 {
				answer = res.Answer.Conclusion[0].Text
			}
			if len(res.ToolRuns) > 0 {
				svc = res.ToolRuns[0].Service
			}
			intent, _ := res.Metadata["intent_type"].(string)
			if err = b.Import(ctx, r.Question, answer, svc, intent); err != nil {
				archiveError(c, err)
				return
			}
		}
		raw[i], err = json.Marshal(r)
		if err != nil {
			archiveError(c, err)
			return
		}
	}
	if err = db.Commit(ctx, b, rows[0].Question, raw, false); err != nil {
		archiveError(c, err)
		return
	}
	c.Status(201)
}
