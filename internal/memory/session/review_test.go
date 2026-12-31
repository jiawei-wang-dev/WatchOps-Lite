package session

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
)

func TestReviewWritesAndHandoffLifetime(t *testing.T) {
	ctx := context.Background()
	file := filepath.Join(t.TempDir(), "reviews.sqlite")
	open := func() *Archive {
		db, err := OpenArchive(file, 8)
		if err != nil {
			t.Fatal(err)
		}
		return db
	}
	db := open()
	k := Scope{"commerce", "payment", "wo-review12"}
	ctx, b, err := db.Bind(ctx, k, 0)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.Commit(ctx, b, "turn", []json.RawMessage{json.RawMessage(`{"id":1}`)}, false); err != nil {
		t.Fatal(err)
	}
	var done sync.WaitGroup
	var wins atomic.Int32
	for i := 0; i < 5; i++ {
		done.Add(1)
		go func() {
			defer done.Done()
			_, err := db.Assess(ctx, k, 1, Assessment{Note: "saved"})
			if err == nil {
				wins.Add(1)
			} else if !errors.Is(err, ErrStale) {
				t.Error(err)
			}
		}()
	}
	done.Wait()
	if wins.Load() != 1 {
		t.Fatal("concurrent writes overwritten")
	}
	report := json.RawMessage(`{"scope":"public sample"}`)
	old, err := db.Publish(ctx, k, 1, report)
	if err != nil {
		t.Fatal(err)
	}
	ref, err := db.Publish(ctx, k, 1, report)
	if err != nil || old == ref {
		t.Fatal("stale reference")
	}
	if err = db.Revoke(ctx, k, 1, old); !errors.Is(err, ErrScope) {
		t.Fatal("revoked newer token")
	}
	if _, err = db.Handoff(ctx, k.Project, k.Service, old); !errors.Is(err, ErrScope) {
		t.Fatal("old reference still active")
	}
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	db = open()
	defer db.Close()
	view, err := db.Annotations(ctx, k)
	if err != nil || len(view) != 1 || view[0].Review.Note != "saved" || view[0].Reference != ref {
		t.Fatal("lost saved annotations")
	}
	if err = db.Delete(ctx, k); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Handoff(ctx, k.Project, k.Service, ref); !errors.Is(err, ErrScope) {
		t.Fatal("handoff survived deletion")
	}
	if v, err := db.Annotations(ctx, k); err != nil || len(v) != 0 {
		t.Fatal("annotation survived deletion")
	}
	if _, err = db.Assess(ctx, k, 1, Assessment{Note: "missing"}); !errors.Is(err, ErrStale) {
		t.Fatal("orphan annotation accepted")
	}
}
