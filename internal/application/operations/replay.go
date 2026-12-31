package operations

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Only these reviewed reports belong to the November case. In particular,
// relayim-latest is a moving alias. Never attach the historical Kafka finding
// or the fix label to a replacement experiment.
var replayFiles = [...]struct{ role, name, digest string }{
	{"early1", "attempt-1", "36aae72d9b094af5d4319b62ed9571768e20ab1d7b3f0b8c105162373208fc2a"},
	{"early2", "attempt-2", "47288a5a947c9b3ecbbc25b2c26936af78c820d078160408979cdc854f7bbacc"},
	{"before", "before-fix-traced", "d545b54857aaf3521bdc57891da6fbe6b90f6118d97fb75ae6465d6b5e7ac7ea"},
	{"after", "latest", "1d76da22bd989011c51043538c0a0e4bc5aea91272422b50df36a3b79066ec9a"},
}

// Output types intentionally have no free-form report text, keys or event IDs.
type ReplayMessage struct {
	Adds      int   `json:"adds"`
	Frames    []int `json:"frames"` // milliseconds from first batch frame
	SameEvent bool  `json:"sameEvent,omitempty"`
	AddGap    int   `json:"addGap,omitempty"` // milliseconds on the Redis clock
}
type ReplayRun struct {
	Role  string      `json:"role"`
	State string      `json:"state"`
	Data  *ReplayData `json:"data,omitempty"`
}
type ReplayData struct {
	At       time.Time       `json:"at"`
	Stored   int             `json:"stored"`
	Paused   int             `json:"paused"`
	Unique   int             `json:"unique"`
	Extra    int             `json:"extra"`
	Missing  int             `json:"missing"`
	Seconds  float64         `json:"seconds"`
	Route    *float64        `json:"route"`
	Store    *float64        `json:"store"`
	Worker   *float64        `json:"worker"`
	Messages []ReplayMessage `json:"messages"`
}
type sourceReport struct {
	Started    time.Time `json:"started_at"`
	Accepted   int       `json:"accepted"`
	Persisted  int       `json:"persisted"`
	Paused     *int      `json:"delivered_during_fault"`
	Delivered  int       `json:"delivered_after_recovery"`
	Missing    *int      `json:"missing"`
	Duplicates *int      `json:"duplicates"`
	Seconds    float64   `json:"recovery_seconds"`
	IDs        []string  `json:"message_ids"`
	Baseline   string    `json:"baseline_message_id"`
	Received   []string  `json:"received_message_ids"`
	Frames     []struct {
		At    time.Time `json:"at"`
		ID    string    `json:"message_id"`
		Event string    `json:"event_id"`
	} `json:"received_frames"`
	Commands []struct {
		At      string `json:"at"`
		Command string `json:"command"`
		Stream  string `json:"stream"`
		ID      string `json:"message_id"`
	} `json:"stream_commands"`
	Fault struct {
		Body Snapshot `json:"body"`
	} `json:"fault_snapshot"`
}

func Replay() []ReplayRun { return replayFrom(reportDir) }

func replayFrom(dir string) []ReplayRun {
	runs := make([]ReplayRun, 0, len(replayFiles))
	for _, spec := range replayFiles {
		run := ReplayRun{Role: spec.role, State: "invalid"}
		raw, err := readCaseFile(filepath.Join(dir, "relayim-"+spec.name+".json"))
		switch {
		case errors.Is(err, os.ErrNotExist):
			run.State = "missing"
		case err != nil:
		case fmt.Sprintf("%x", sha256.Sum256(raw)) != spec.digest:
			run.State = "changed"
		default:
			if data := projectReplay(raw, spec.role); data != nil {
				run.Data = data
				run.State = "ok"
			}
		}
		runs = append(runs, run)
	}
	return runs
}

func readCaseFile(name string) ([]byte, error) {
	const limit = 128 << 10
	info, err := os.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > limit {
		return nil, errors.New("invalid archive")
	}
	f, err := os.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	// One bounded allocation. Reject truncation or growth during the read.
	data := make([]byte, info.Size()+1)
	n, err := io.ReadFull(f, data)
	if n != int(info.Size()) || err != io.ErrUnexpectedEOF {
		return nil, errors.New("inconsistent archive size")
	}
	return data[:n], nil
}

func projectReplay(raw []byte, role string) *ReplayData {
	var r sourceReport
	if json.Unmarshal(raw, &r) != nil || r.Started.IsZero() || r.Seconds <= 0 || r.Fault.Body.SystemID != "relayim" || r.Fault.Body.Service != "message-worker" ||
		r.Accepted != 12 || len(r.IDs) != 12 || r.Persisted != 12 || r.Delivered != 12 || r.Paused == nil || *r.Paused != 0 || r.Missing == nil || *r.Missing != 0 || r.Duplicates == nil || r.Baseline == "" {
		return nil
	}
	index := make(map[string]int, 12)
	for i, id := range r.IDs {
		if _, seen := index[id]; seen || id == "" || id == r.Baseline {
			return nil
		}
		index[id] = i
	}
	d := &ReplayData{At: r.Started.UTC(), Stored: r.Persisted, Paused: *r.Paused, Unique: r.Delivered, Extra: *r.Duplicates, Missing: *r.Missing, Seconds: r.Seconds}
	for _, metric := range r.Fault.Body.Metrics {
		if metric.Status != "ok" {
			continue
		}
		switch metric.ID {
		case "route_lag":
			d.Route = metric.Value
		case "store_lag":
			d.Store = metric.Value
		case "worker_up":
			d.Worker = metric.Value
		}
	}
	if role == "early1" || role == "early2" {
		if *r.Duplicates < 0 || r.Frames != nil || r.Commands != nil || r.Received != nil {
			return nil
		}
		return d
	}
	if role != "before" && role != "after" {
		return nil
	}
	d.Messages = make([]ReplayMessage, len(index))
	var first, last time.Time
	var baseFrames, baseAdds int
	var accepted [12]int
	var events, streams [12]string
	var timestamps [12]float64
	for _, id := range r.Received {
		i, ok := index[id]
		if !ok {
			return nil
		}
		accepted[i]++
	}
	for _, f := range r.Frames {
		if f.ID == r.Baseline {
			baseFrames++
			continue
		}
		i, ok := index[f.ID]
		if !ok || f.Event == "" || f.At.IsZero() || f.At.Before(last) {
			return nil
		}
		if first.IsZero() {
			first = f.At
		}
		last = f.At
		m := &d.Messages[i]
		if m.Frames != nil {
			if events[i] != f.Event {
				return nil
			}
			m.SameEvent = true
		}
		events[i] = f.Event
		m.Frames = append(m.Frames, int(f.At.Sub(first).Milliseconds()))
	}
	for _, c := range r.Commands {
		if !strings.EqualFold(c.Command, "XADD") {
			continue
		}
		if c.ID == r.Baseline {
			baseAdds++
			continue
		}
		i, ok := index[c.ID]
		stamp, err := strconv.ParseFloat(c.At, 64)
		if !ok || c.Stream == "" || err != nil || !(stamp > 0 && stamp < 1e10) {
			return nil
		}
		m := &d.Messages[i]
		if m.Adds > 0 {
			if streams[i] != c.Stream || stamp < timestamps[i] {
				return nil
			}
			m.AddGap = int((stamp-timestamps[i])*1000 + 0.5)
		}
		m.Adds++
		streams[i], timestamps[i] = c.Stream, stamp
	}
	if baseFrames != 1 || baseAdds != 1 {
		return nil
	}
	// Report roles identify provenance, not expected outcomes. Reconcile
	// independent command, frame and client lists before analyzing the case.
	extra := 0
	for i, m := range d.Messages {
		n := len(m.Frames)
		if n < 1 || m.Adds != n || accepted[i] != n {
			return nil
		}
		extra += n - 1
	}
	if extra != *r.Duplicates {
		return nil
	}
	return d
}
