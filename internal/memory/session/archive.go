package session

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

var ErrScope = errors.New("conversation unavailable in this scope")
var ErrStale = errors.New("conversation version changed")

type boundKey struct{}
type Scope struct{ Project, Service, Session string }
type Archive struct {
	db     *sql.DB
	window int
}
type Bound struct {
	Scope
	Revision int
	live     *LocalStore
	previous []byte
}
type Header struct {
	Project string `json:"project"`
	Service string `json:"service"`
	ID      string `json:"id"`
	Title   string `json:"title"`
	Count   int    `json:"count"`
	Time    int64  `json:"time"`
}

func OpenArchive(path string, window int) (*Archive, error) {
	if !filepath.IsAbs(path) || window < 1 {
		return nil, errors.New("invalid archive config")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = f.Close(); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`PRAGMA busy_timeout=5000;
 PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS chats(
 id TEXT PRIMARY KEY,project TEXT NOT NULL,service TEXT NOT NULL,title TEXT NOT NULL,
 revision INTEGER NOT NULL,updated INTEGER NOT NULL,snapshot BLOB NOT NULL,
 UNIQUE(project,service,id));
 CREATE INDEX IF NOT EXISTS by_project ON chats(project,updated DESC);
 CREATE TABLE IF NOT EXISTS turns(
 project TEXT NOT NULL,service TEXT NOT NULL,id TEXT NOT NULL,ordinal INTEGER NOT NULL,
 payload BLOB NOT NULL,PRIMARY KEY(project,service,id,ordinal),
 FOREIGN KEY(project,service,id) REFERENCES chats(project,service,id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS assessments (
  project TEXT NOT NULL,service TEXT NOT NULL,id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,version INTEGER NOT NULL,feedback BLOB NOT NULL,
  PRIMARY KEY(project,service,id,ordinal),
  FOREIGN KEY(project,service,id,ordinal) REFERENCES turns(project,service,id,ordinal) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS handoffs (
  project TEXT NOT NULL,service TEXT NOT NULL,id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,reference TEXT UNIQUE NOT NULL, document BLOB NOT NULL,
  PRIMARY KEY(project,service,id,ordinal),
  FOREIGN KEY(project,service,id,ordinal) REFERENCES turns(project,service,id,ordinal) ON DELETE CASCADE);`)
	if err != nil {
		db.Close()
		return nil, err
	}
	return &Archive{db, window}, nil
}
func (a *Archive) Close() error { return a.db.Close() }
func (a *Archive) List(ctx context.Context, p string) ([]Header, error) {
	rows, err := a.db.QueryContext(ctx, "SELECT project,service,id,title,revision,updated FROM chats WHERE project=? ORDER BY updated DESC", p)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Header{}
	for rows.Next() {
		var h Header
		if err = rows.Scan(&h.Project, &h.Service, &h.ID, &h.Title, &h.Count, &h.Time); err != nil {
			return nil, err
		}
		out = append(out, h)
	}
	return out, rows.Err()
}
func (a *Archive) Read(ctx context.Context, k Scope) ([]json.RawMessage, error) {
	rows, err := a.db.QueryContext(ctx, "SELECT payload FROM turns WHERE project=? AND service=? AND id=? ORDER BY ordinal", k.Project, k.Service, k.Session)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []json.RawMessage
	for rows.Next() {
		var b []byte
		if err = rows.Scan(&b); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, ErrScope
	}
	return out, nil
}
func (a *Archive) Delete(ctx context.Context, k Scope) error {
	res, err := a.db.ExecContext(ctx, "DELETE FROM chats WHERE project=? AND service=? AND id=?", k.Project, k.Service, k.Session)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrScope
	}
	return nil
}

// A private working copy per request keeps streaming tool calls outside SQLite transactions.
// Only an accepted turn commits its bounded memory and full transcript together.
func (a *Archive) Bind(ctx context.Context, k Scope, expected int) (context.Context, *Bound, error) {
	b := &Bound{Scope: k, live: NewLocalStore(a.window, time.Hour)}
	err := a.db.QueryRowContext(ctx, "SELECT revision,snapshot FROM chats WHERE project=? AND service=? AND id=?", k.Project, k.Service, k.Session).Scan(&b.Revision, &b.previous)
	if errors.Is(err, sql.ErrNoRows) {
		if expected != 0 {
			return ctx, nil, ErrScope
		}
		var n int
		if err = a.db.QueryRowContext(ctx, "SELECT count(*) FROM chats WHERE id=?", k.Session).Scan(&n); err != nil {
			return ctx, nil, err
		}
		if n != 0 {
			return ctx, nil, ErrScope
		}
		f := EmptyFocus()
		if k.Service != "" {
			f.CurrentService = k.Service
			f.KnownSlots["service"] = k.Service
		}
		b.previous, _ = json.Marshal(localState{ContextSnapshot{EmptySummary(), []Message{}}, f})
	} else if err != nil {
		return ctx, nil, err
	}
	if expected >= 0 && b.Revision != expected {
		return ctx, nil, ErrStale
	}
	b.live.entries[k.Session] = localEntry{b.previous, time.Now().Add(time.Hour)}
	return context.WithValue(ctx, boundKey{}, b), b, nil
}
func (a *Archive) Commit(ctx context.Context, b *Bound, title string, rows []json.RawMessage, failed bool) error {
	if len(rows) == 0 || strings.TrimSpace(title) == "" {
		return ErrScope
	}
	b.live.mu.Lock()
	snapshot := b.live.entries[b.Session].data
	b.live.mu.Unlock()
	if failed {
		snapshot = b.previous
	}
	r := []rune(title)
	if len(r) > 110 {
		title = string(r[:110])
	}
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var res sql.Result
	if b.Revision == 0 {
		res, err = tx.ExecContext(ctx, "INSERT INTO chats(id,project,service,title,revision,updated,snapshot) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING", b.Session, b.Project, b.Service, title, len(rows), time.Now().UnixMilli(), snapshot)
	} else {
		res, err = tx.ExecContext(ctx, "UPDATE chats SET revision=revision+?,updated=?,snapshot=? WHERE project=? AND service=? AND id=? AND revision=?", len(rows), time.Now().UnixMilli(), snapshot, b.Project, b.Service, b.Session, b.Revision)
	}
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrStale
	}
	for i, row := range rows {
		if !json.Valid(row) {
			return ErrScope
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO turns VALUES(?,?,?,?,?)", b.Project, b.Service, b.Session, b.Revision+i+1, []byte(row))
		if err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Seed only conversational text and explicit service slots for legacy browser imports.
func (b *Bound) Import(ctx context.Context, question, answer, service, intent string) error {
	for _, m := range []Message{{Role: RoleUser, Content: question, CreatedAt: time.Now().UTC()}, {Role: RoleAssistant, Content: answer, CreatedAt: time.Now().UTC()}} {
		if strings.TrimSpace(m.Content) != "" {
			if err := b.live.AppendMessage(ctx, b.Session, m); err != nil {
				return err
			}
		}
	}
	f, err := b.live.LoadFocus(ctx, b.Session)
	if err != nil {
		return err
	}
	if b.Service != "" {
		service = b.Service
	}
	if service != "" {
		f.CurrentService = service
		f.KnownSlots["service"] = service
	}
	f.LastIntent = intent
	return b.live.SaveFocus(ctx, b.Session, f)
}
