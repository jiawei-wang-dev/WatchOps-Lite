package session

import (
	"context"
	"strconv"
	"testing"
	"time"
)

func TestLocalConversation(t *testing.T) {
	s := NewLocalStore(2, time.Hour)
	c := context.Background()
	now := time.Now()
	s.now = func() time.Time { return now }
	f := EmptyFocus()
	f.KnownSlots["service"] = "checkout"
	if err := s.SaveFocus(c, "a", f); err != nil {
		t.Fatal(err)
	}
	f.KnownSlots["service"] = "other"
	if err := s.SaveFocus(c, "a", f); err != ErrVersionConflict {
		t.Fatal(err)
	}
	for _, q := range []string{"old", "ask", "answer"} {
		if err := s.AppendMessage(c, "a", Message{Content: q, Role: RoleUser}); err != nil {
			t.Fatal(err)
		}
	}
	x, _ := s.LoadFocus(c, "a")
	y, _ := s.LoadFocus(c, "b")
	rows, _ := s.GetRecentMessages(c, "a", 0)
	if x.KnownSlots["service"] != "checkout" || y.Version != 0 || len(rows) != 2 || rows[0].Content != "ask" {
		t.Fatal(x, y, rows)
	}
	if s.UpdateSummary(c, "a", EmptySummary(), 0) != nil || s.UpdateSummary(c, "a", EmptySummary(), 0) != ErrVersionConflict {
		t.Fatal("summary version")
	}
	now = now.Add(time.Hour)
	v, _ := s.LoadContext(c, "a")
	if len(v.RecentMessages) > 0 || v.Summary.Version != 0 {
		t.Fatal(v)
	}
	for i := 0; i <= localCapacity; i++ {
		now = now.Add(time.Second)
		if err := s.SaveFocus(c, strconv.Itoa(i), f); err != nil {
			t.Fatal(err)
		}
	}
	if _, ok := s.entries["0"]; ok || len(s.entries) != localCapacity {
		t.Fatal("capacity")
	}
	if s.ClearHistory(c, "1") != nil || len(s.entries) != localCapacity-1 {
		t.Fatal("clear")
	}
}
