package session

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"testing"
	"time"
)

func TestArchiveIsolationAndRestart(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "chat.db")
	open := func() *Archive {
		a, e := OpenArchive(path, 10)
		if e != nil {
			t.Fatal(e)
		}
		return a
	}
	a := open()
	k := Scope{"commerce", "payment", "wo-history1"}
	bound, b, err := a.Bind(ctx, k, 0)
	if err != nil {
		t.Fatal(err)
	}
	shared := NewLocalStore(10, time.Hour)
	if err = shared.AppendMessage(bound, k.Session, Message{Role: RoleUser, Content: "timeout", CreatedAt: time.Now().Add(-48 * time.Hour)}); err != nil {
		t.Fatal(err)
	}
	rows := []json.RawMessage{json.RawMessage(`{"events":["test"]}`)}
	if err = a.Commit(bound, b, "query", rows, false); err != nil {
		t.Fatal(err)
	}
	if err = a.Close(); err != nil {
		t.Fatal(err)
	}
	a = open()
	defer a.Close()
	for _, bad := range []Scope{{"messaging", "payment", k.Session}, {"commerce", "orders", k.Session}} {
		if _, _, e := a.Bind(ctx, bad, 0); !errors.Is(e, ErrScope) {
			t.Fatal(e)
		}
		if _, e := a.Read(ctx, bad); !errors.Is(e, ErrScope) {
			t.Fatal(e)
		}
		if e := a.Delete(ctx, bad); !errors.Is(e, ErrScope) {
			t.Fatal(e)
		}
	}
	restored, first, err := a.Bind(ctx, k, 1)
	if err != nil {
		t.Fatal(err)
	}
	f, e := shared.LoadFocus(restored, k.Session)
	if e != nil || f.CurrentService != "payment" {
		t.Fatal(f, e)
	}
	snap, e := shared.LoadContext(restored, k.Session)
	if e != nil || len(snap.RecentMessages) != 1 {
		t.Fatal(snap, e)
	}
	_, second, e := a.Bind(ctx, k, 1)
	if e != nil {
		t.Fatal(e)
	}
	if e = a.Commit(ctx, first, "bad", append(rows, json.RawMessage("bad")), false); !errors.Is(e, ErrScope) {
		t.Fatal(e)
	}
	if e = a.Commit(ctx, first, "ok", rows, false); e != nil {
		t.Fatal(e)
	}
	if e = a.Commit(ctx, second, "stale", rows, false); !errors.Is(e, ErrStale) {
		t.Fatal(e)
	}
	if got, e := a.Read(ctx, k); e != nil || len(got) != 2 {
		t.Fatal(e, len(got))
	}
	if e = a.Delete(ctx, k); e != nil {
		t.Fatal(e)
	}
	if _, e = a.Read(ctx, k); !errors.Is(e, ErrScope) {
		t.Fatal(e)
	}
	if e = a.Commit(ctx, second, "late", rows, false); !errors.Is(e, ErrStale) {
		t.Fatal(e)
	}
}
