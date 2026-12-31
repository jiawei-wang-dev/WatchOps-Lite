package handler

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/studio"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/memory/session"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/observability"
	webui "github.com/jiawei-wang-dev/WatchOps-Lite/web"
)

func decodeStudio(c *gin.Context, dst any) bool {
	d := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 32<<10))
	d.DisallowUnknownFields()
	var payload json.RawMessage
	if d.Decode(&payload) != nil || d.Decode(new(any)) != io.EOF || len(payload) == 0 || payload[0] != '{' {
		c.AbortWithStatusJSON(400, gin.H{"error": "invalid parameters"})
		return false
	}
	fields := json.NewDecoder(bytes.NewReader(payload))
	fields.DisallowUnknownFields()
	if fields.Decode(dst) != nil {
		c.AbortWithStatusJSON(400, gin.H{"error": "invalid parameters"})
		return false
	}
	return true
}

func mountStudio(api *gin.RouterGroup, db *session.Archive, analyst *studio.Analyst) {
	g := api.Group("/studio", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		if c.Request.Method != "GET" && c.GetHeader("X-WatchOps-Client") != "workspace" {
			c.AbortWithStatus(403)
			return
		}
		c.Next()
	})
	g.GET("/model", func(c *gin.Context) {
		if analyst.Ready() {
			c.JSON(200, gin.H{"available": true, "model": analyst.Model})
			return
		}
		c.JSON(200, gin.H{"available": false})
	})
	g.GET("/targets", func(c *gin.Context) { c.JSON(200, studio.Catalog()) })
	mountReadOnly(g, db)
	inv := g.Group("/investigations/:id", func(c *gin.Context) {
		k, ok := archiveScope(c, c.Param("id"))
		if !ok {
			archiveError(c, session.ErrScope)
			return
		}
		c.Set("scope", k)
		c.Next()
	})
	inv.POST("/turn", func(c *gin.Context) { capturedTurn(c, db, c.MustGet("scope").(session.Scope), analyst) })
	inv.GET("", func(c *gin.Context) {
		k := c.MustGet("scope").(session.Scope)
		rows, err := db.Read(c.Request.Context(), k)
		if err != nil {
			archiveError(c, err)
			return
		}
		annotations, err := db.Annotations(c.Request.Context(), k)
		if err != nil {
			archiveError(c, err)
			return
		}
		if len(annotations) != len(rows) {
			archiveError(c, session.ErrStale)
			return
		}
		turns := make([]savedTurn, len(rows))
		for i, raw := range rows {
			t := &turns[i]
			if json.Unmarshal(raw, t) != nil || !matches(t, k, i+1) {
				archiveError(c, session.ErrScope)
				return
			}
			if t.Report == nil {
				t.Report = agentProjection(*t)
			}
		}
		c.JSON(200, gin.H{"id": k.Session, "turns": turns, "annotations": annotations})
	})
	inv.POST("/:ordinal/review", func(c *gin.Context) {
		k := c.MustGet("scope").(session.Scope)
		t, ok := visibleTurn(c, db, k)
		if !ok {
			return
		}
		var review session.Assessment
		if !decodeStudio(c, &review) {
			return
		}
		if review.Rating < -1 || review.Rating > 1 || review.Revision < 0 || utf8.RuneCountInString(review.Note) > 3000 || utf8.RuneCountInString(review.Feedback) > 700 {
			c.AbortWithStatus(400)
			return
		}
		r := t.Report
		if r == nil {
			r = agentProjection(t)
		}
		for id, val := range review.Verdicts {
			found := false
			for _, h := range r.Hypotheses {
				if h.ID == id {
					found = true
				}
			}
			if !found || (val != "open" && val != "accepted" && val != "rejected") {
				c.AbortWithStatus(400)
				return
			}
		}
		v, err := db.Assess(c.Request.Context(), k, t.Index, review)
		if err != nil {
			archiveError(c, err)
			return
		}
		c.JSON(200, v)
	})
	inv.POST("/:ordinal/share", func(c *gin.Context) {
		k := c.MustGet("scope").(session.Scope)
		t, ok := visibleTurn(c, db, k)
		if !ok {
			return
		}
		// Only reports computed against the bundled table or independently checked
		// archive are exportable. Never hand a client's chat content to another agent.
		r := t.Report
		if r == nil || (r.Source != "simulation" && r.Source != "archive" && r.Source != "snapshot") || r.Check() != nil {
			c.AbortWithStatus(422)
			return
		}
		raw, err := json.Marshal(shared{Project: t.Project, Service: t.Service, Ordinal: t.Index, Report: r})
		if err != nil {
			archiveError(c, err)
			return
		}
		ref, err := db.Publish(c.Request.Context(), k, t.Index, raw)
		if err != nil {
			archiveError(c, err)
			return
		}
		c.JSON(201, gin.H{"reference": ref})
	})
	inv.DELETE("/:ordinal/share", func(c *gin.Context) {
		k := c.MustGet("scope").(session.Scope)
		index, err := strconv.Atoi(c.Param("ordinal"))
		if err != nil || index <= 0 {
			c.AbortWithStatus(400)
			return
		}
		if err = db.Revoke(c.Request.Context(), k, index, c.GetHeader("X-WatchOps-Reference")); err != nil {
			archiveError(c, err)
			return
		}
		c.Status(204)
	})
}
func matches(t *savedTurn, k session.Scope, n int) bool {
	return t.ID == k.Session && t.Project == k.Project && t.Service == k.Service && t.Index == n
}
func visibleTurn(c *gin.Context, db *session.Archive, k session.Scope) (t savedTurn, ok bool) {
	n, err := strconv.Atoi(c.Param("ordinal"))
	if err != nil || n < 1 {
		c.AbortWithStatus(400)
		return
	}
	rows, err := db.Read(c.Request.Context(), k)
	if err != nil {
		archiveError(c, err)
		return
	}
	if n > len(rows) || json.Unmarshal(rows[n-1], &t) != nil || !matches(&t, k, n) {
		archiveError(c, session.ErrScope)
		return
	}
	return t, true
}

type ask struct {
	Question  string           `json:"question"`
	Selection studio.Selection `json:"selection"`
	Revision  int              `json:"revision"`
}

func capturedTurn(c *gin.Context, db *session.Archive, k session.Scope, analyst *studio.Analyst) {
	var req ask
	if !decodeStudio(c, &req) {
		return
	}
	req.Question = strings.TrimSpace(req.Question)
	if req.Question == "" || utf8.RuneCountInString(req.Question) > 2000 || req.Revision < 0 {
		c.AbortWithStatus(400)
		return
	}
	receive, allow := modelRequest(c, analyst, req.Question, req.Selection.Kind == "sample" || req.Selection.Kind == "delivery_replay")
	if !allow {
		return
	}
	ctx, b, err := db.Bind(c.Request.Context(), k, req.Revision)
	if err != nil {
		archiveError(c, err)
		return
	}
	if req.Revision > 0 {
		rows, err := db.Read(ctx, k)
		if err != nil {
			archiveError(c, err)
			return
		}
		var first savedTurn
		if json.Unmarshal(rows[0], &first) != nil || first.Report == nil || !first.Report.Selection.Same(req.Selection) {
			archiveError(c, session.ErrStale)
			return
		}
	}
	t := savedTurn{ID: k.Session, Project: k.Project, Service: k.Service, Question: req.Question, Index: req.Revision + 1, Mode: req.Selection.Kind, Start: time.Now().UTC(), Events: []savedEvent{}}
	ctx, out := startCapture(ctx, c, &t)
	if out.run != nil {
		defer func() {
			if t.Trace == nil {
				out.run.Finish(true)
			}
		}()
	}
	target, _ := studio.Find(k.Project, k.Service)
	switch req.Selection.Kind {
	case "sample":
		t.Report, err = studio.InspectSample(ctx, target, req.Selection, req.Question, out.step)
	case "delivery_replay":
		raw, _ := webui.Files.ReadFile("replay.json")
		t.Report, err = studio.InspectReplay(ctx, target, req.Selection, req.Question, raw, out.step)
	case "manual":
		if req.Selection != (studio.Selection{Kind: "manual"}) || k.Service == "" {
			err = studio.ErrRange
			break
		}
		t.Report = &studio.Report{Selection: req.Selection, Source: "manual", Status: "limited", Title: studio.Tx("已记录现场描述", "Observation saved"), Body: studio.Tx("这条记录来自人工输入，未查询任何服务。", "Manual entry. No service was queried."), Next: studio.Tx("在下方补充发生时间、影响范围或脱敏证据。", "Add the time, impact or redacted evidence below."), Limits: studio.Tx("尚无独立观测。", "No independent observations."), Verification: studio.Tx("待人工核实", "Manual review needed")}
		t.Report.Refs = []string{t.Report.Add("manual", studio.Tx("手动记录", "Note"), "Manual", t.Start.Format(time.RFC3339), req.Question, req.Question, "reference")}
		t.Report.AddStep("save_note", studio.Tx("记录手动证据", "Record note"), t.Report.Refs...)
		out.step(t.Report.Steps[0])
	default:
		err = studio.ErrRange
	}
	if err != nil || t.Report == nil {
		if out.started {
			out.fail(err)
			return
		}
		c.AbortWithStatusJSON(422, gin.H{"error": "evidence unavailable for this scope"})
		return
	}
	if out.failed || ctx.Err() != nil {
		return
	}
	if receive != nil {
		child, span := observability.StartSpan(ctx, "studio.analysis")
		out.write("analysis_started", gin.H{"model": receive.Model})
		err = analyze(child, receive, db, k, &t)
		if err != nil || t.Analysis == nil || t.Analysis.State != "ok" {
			observability.MarkError(span, "model unavailable")
		}
		span.End()
		if err != nil {
			out.fail(err)
			return
		}
	}
	if out.failed || ctx.Err() != nil {
		return
	}
	if err = b.Import(ctx, t.Question, t.Report.Title[0], k.Service, req.Selection.Kind); err != nil {
		out.fail(err)
		return
	}
	t.Trace = out.run.Finish(false)
	t.End = time.Now().UTC()
	t.Latency = t.End.Sub(t.Start).Milliseconds()
	raw, err := json.Marshal(t)
	if err != nil {
		out.fail(err)
		return
	}
	if err = db.Commit(ctx, b, req.Question, []json.RawMessage{raw}, false); err != nil {
		out.fail(err)
		return
	}
	if t.Stream {
		out.write("inspection_completed", gin.H{"index": t.Index})
		return
	}
	c.JSON(201, t)
}

type shared struct {
	Project string         `json:"project"`
	Service string         `json:"service"`
	Ordinal int            `json:"ordinal"`
	Report  *studio.Report `json:"report"`
}

var shareRef = regexp.MustCompile(`^woi_[0-9a-f]{48}$`)

func mountReadOnly(g *gin.RouterGroup, db *session.Archive) {
	g.POST("/capture", func(c *gin.Context) {
		var read struct {
			Project   string           `json:"project"`
			Service   string           `json:"service"`
			Selection studio.Selection `json:"selection"`
		}
		if !decodeStudio(c, &read) {
			return
		}
		t, ok := studio.Find(read.Project, read.Service)
		if !ok {
			archiveError(c, session.ErrScope)
			return
		}
		r, err := studio.Sample(t, read.Selection, "compare metrics")
		if err != nil {
			c.AbortWithStatus(422)
			return
		}
		c.JSON(200, shared{read.Project, read.Service, 0, r})
	})
	g.POST("/shared", func(c *gin.Context) {
		ref := c.GetHeader("X-WatchOps-Reference")
		if !shareRef.MatchString(ref) {
			c.AbortWithStatus(404)
			return
		}
		doc, err := db.Handoff(c.Request.Context(), c.GetHeader("X-WatchOps-Project"), c.GetHeader("X-WatchOps-Service"), ref)
		if err != nil {
			archiveError(c, err)
			return
		}
		c.Data(200, "application/json", doc)
	})
}
