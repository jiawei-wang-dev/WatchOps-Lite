package session

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
)

type Assessment struct {
	Feedback string            `json:"feedback,omitempty"`
	Revision int               `json:"revision"`
	Rating   int               `json:"rating"`
	Note     string            `json:"note"`
	Verdicts map[string]string `json:"verdicts"`
	Resolved bool              `json:"resolved"`
}
type Annotation struct {
	Ordinal   int        `json:"ordinal"`
	Review    Assessment `json:"review"`
	Reference string     `json:"reference,omitempty"`
}

func (a *Archive) Annotations(ctx context.Context, k Scope) ([]Annotation, error) {
	rows, err := a.db.QueryContext(ctx, `SELECT t.ordinal, a.feedback, COALESCE(h.reference,'')
 FROM turns t LEFT JOIN assessments a USING(project,service,id,ordinal) LEFT JOIN handoffs h USING(project,service,id,ordinal)
 WHERE t.project=? AND t.service=? AND t.id=? ORDER BY t.ordinal`, k.Project, k.Service, k.Session)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Annotation{}
	for rows.Next() {
		var ann Annotation
		var raw []byte
		if err := rows.Scan(&ann.Ordinal, &raw, &ann.Reference); err != nil {
			return nil, err
		}
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &ann.Review); err != nil {
				return nil, err
			}
		}
		out = append(out, ann)
	}
	return out, rows.Err()
}
func (a *Archive) Assess(ctx context.Context, k Scope, ordinal int, v Assessment) (Assessment, error) {
	v.Revision++
	raw, err := json.Marshal(v)
	if err != nil {
		return Assessment{}, err
	}
	var res sql.Result
	if v.Revision == 1 {
		res, err = a.db.ExecContext(ctx, `INSERT INTO assessments(project,service,id,ordinal,version,feedback)
  SELECT project,service,id,ordinal,1,? FROM turns WHERE project=? AND service=? AND id=? AND ordinal=? ON CONFLICT DO NOTHING`,
			raw, k.Project, k.Service, k.Session, ordinal)
	} else {
		res, err = a.db.ExecContext(ctx, `UPDATE assessments SET version=version+1,feedback=?
  WHERE project=? AND service=? AND id=? AND ordinal=? AND version=?`, raw, k.Project, k.Service, k.Session, ordinal, v.Revision-1)
	}
	if err != nil {
		return Assessment{}, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return Assessment{}, ErrStale
	}
	return v, nil
}

// Share a frozen, explicitly projected document only. The bridge cannot enumerate
// conversations and never gets an archive path or a session identifier.
func (a *Archive) Publish(ctx context.Context, k Scope, ordinal int, doc json.RawMessage) (string, error) {
	if !json.Valid(doc) {
		return "", ErrScope
	}
	var token [24]byte
	if _, err := rand.Read(token[:]); err != nil {
		return "", err
	}
	ref := "woi_" + hex.EncodeToString(token[:])
	res, err := a.db.ExecContext(ctx, `INSERT INTO handoffs(project,service,id,ordinal,reference,document)
 SELECT project,service,id,ordinal,?,? FROM turns WHERE project=? AND service=? AND id=? AND ordinal=?
 ON CONFLICT(project,service,id,ordinal) DO UPDATE SET reference=excluded.reference,document=excluded.document`, ref, []byte(doc), k.Project, k.Service, k.Session, ordinal)
	if err != nil {
		return "", err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return "", ErrScope
	}
	return ref, nil
}
func (a *Archive) Revoke(ctx context.Context, k Scope, ordinal int, ref string) error {
	res, err := a.db.ExecContext(ctx, "DELETE FROM handoffs WHERE project=? AND service=? AND id=? AND ordinal=? AND reference=?", k.Project, k.Service, k.Session, ordinal, ref)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrScope
	}
	return nil
}
func (a *Archive) Handoff(ctx context.Context, p, s, ref string) (json.RawMessage, error) {
	var raw []byte
	err := a.db.QueryRowContext(ctx, "SELECT document FROM handoffs WHERE project=? AND service=? AND reference=?", p, s, ref).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrScope
	}
	return raw, err
}
