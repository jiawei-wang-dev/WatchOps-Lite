package session

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"
)

// LocalStore provides bounded, process-only conversation state for a single-machine preview.
// A serialized snapshot isolates mutable metadata, including maps in SessionFocus.
type LocalStore struct {
	mu      sync.Mutex
	entries map[string]localEntry
	window  int
	ttl     time.Duration
	now     func() time.Time
}
type localEntry struct {
	data    []byte
	expires time.Time
}
type localState struct {
	ContextSnapshot
	Focus SessionFocus
}

const localCapacity = 64

func NewLocalStore(window int, ttl time.Duration) *LocalStore {
	return &LocalStore{entries: make(map[string]localEntry), window: window, ttl: ttl, now: time.Now}
}
func (s *LocalStore) access(ctx context.Context, id string, fn func(*localState) error) (localState, error) {
	var v localState
	if isolated, ok := ctx.Value(boundKey{}).(*Bound); ok && s != isolated.live {
		if isolated.Session != id {
			return v, ErrScope
		}
		return isolated.live.access(ctx, id, fn)
	}
	if strings.TrimSpace(id) == "" {
		return v, errors.New("session ID required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return v, err
	}
	now := s.now()
	var oldest string
	for k, e := range s.entries {
		if !e.expires.After(now) {
			delete(s.entries, k)
			continue
		}
		if oldest == "" || e.expires.Before(s.entries[oldest].expires) {
			oldest = k
		}
	}
	entry, found := s.entries[id]
	if found {
		if err := json.Unmarshal(entry.data, &v); err != nil {
			return v, err
		}
	} else {
		v.Focus = EmptyFocus()
		v.Summary = EmptySummary()
		v.RecentMessages = []Message{}
	}
	if fn == nil {
		return v, nil
	}
	if err := fn(&v); err != nil {
		return v, err
	}
	data, err := json.Marshal(v)
	if err != nil {
		return v, err
	}
	if len(data) > 1<<20 {
		return v, errors.New("local session too large")
	}
	if !found && len(s.entries) >= localCapacity {
		delete(s.entries, oldest)
	}
	s.entries[id] = localEntry{data, now.Add(s.ttl)}
	return v, nil
}
func (s *LocalStore) AppendMessage(ctx context.Context, id string, m Message) error {
	if err := m.Validate(); err != nil {
		return err
	}
	_, err := s.access(ctx, id, func(v *localState) error {
		v.RecentMessages = append(v.RecentMessages, m)
		if n := len(v.RecentMessages) - s.window; n > 0 {
			v.RecentMessages = v.RecentMessages[n:]
		}
		return nil
	})
	return err
}
func (s *LocalStore) GetRecentMessages(ctx context.Context, id string, limit int) ([]Message, error) {
	v, err := s.access(ctx, id, nil)
	rows := v.RecentMessages
	if limit > 0 && limit < len(rows) {
		rows = rows[len(rows)-limit:]
	}
	return rows, err
}
func (s *LocalStore) GetSummary(ctx context.Context, id string) (Summary, error) {
	v, err := s.access(ctx, id, nil)
	return v.Summary, err
}
func (s *LocalStore) UpdateSummary(ctx context.Context, id string, x Summary, expected int64) error {
	_, err := s.access(ctx, id, func(v *localState) error {
		if v.Summary.Version != expected {
			return ErrVersionConflict
		}
		x.Version = expected + 1
		x.UpdatedAt = s.now().UTC()
		v.Summary = x
		return nil
	})
	return err
}
func (s *LocalStore) LoadContext(ctx context.Context, id string) (ContextSnapshot, error) {
	v, err := s.access(ctx, id, nil)
	return v.ContextSnapshot, err
}
func (s *LocalStore) LoadFocus(ctx context.Context, id string) (SessionFocus, error) {
	v, err := s.access(ctx, id, nil)
	return v.Focus, err
}
func (s *LocalStore) SaveFocus(ctx context.Context, id string, x SessionFocus) error {
	_, err := s.access(ctx, id, func(v *localState) error {
		if v.Focus.Version != x.Version {
			return ErrVersionConflict
		}
		x.Version++
		x.UpdatedAt = s.now().UTC()
		v.Focus = x
		return nil
	})
	return err
}
func (s *LocalStore) ClearHistory(ctx context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	delete(s.entries, id)
	return nil
}
