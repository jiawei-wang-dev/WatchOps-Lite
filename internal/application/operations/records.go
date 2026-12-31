package operations

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/evidence"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/evidence/processor"
)

var ErrRecordNotFound = errors.New("investigation not found")
var ErrRecordConflict = errors.New("investigation version conflict")
var ErrInvalidRecord = errors.New("invalid stored investigation")
var recordID = regexp.MustCompile(`^inv-[a-f0-9]{32}$`)

type InvestigationRequest struct {
	SystemID string    `json:"system_id"`
	Service  string    `json:"service"`
	From     time.Time `json:"from"`
	To       time.Time `json:"to"`
	Symptom  string    `json:"symptom"`
	ParentID string    `json:"parent_id,omitempty"`
	ReportID string    `json:"report_id,omitempty"`
	Stage    string    `json:"stage,omitempty"`
}
type Investigation struct {
	ID           string                        `json:"id"`
	Version      int                           `json:"version"`
	CreatedAt    time.Time                     `json:"created_at"`
	UpdatedAt    time.Time                     `json:"updated_at"`
	Request      InvestigationRequest          `json:"request"`
	Snapshot     Snapshot                      `json:"snapshot"`
	Logs         LogResult                     `json:"logs"`
	Conclusion   string                        `json:"conclusion"`
	CitationIDs  []string                      `json:"citation_ids"`
	Evidence     []processor.ProcessedEvidence `json:"evidence"`
	Limitations  []string                      `json:"limitations"`
	DurationMS   int64                         `json:"duration_ms"`
	Mode         string                        `json:"mode"`
	Source       string                        `json:"source"`
	ReportSHA256 string                        `json:"report_sha256,omitempty"`
	ReviewStatus string                        `json:"review_status"`
	Notes        string                        `json:"notes"`
}
type RecordStore struct {
	dir string
	mu  sync.Mutex
}

func NewRecordStore(dir string) *RecordStore { return &RecordStore{dir: dir} }

func (s *RecordStore) write(ctx context.Context, record Investigation) error {
	if err := os.MkdirAll(s.dir, 0700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(record, "", "  ")
	if err != nil {
		return err
	}
	file, err := os.CreateTemp(s.dir, ".investigation-*")
	if err != nil {
		return err
	}
	name := file.Name()
	defer os.Remove(name)
	if _, err = file.Write(data); err != nil {
		file.Close()
		return err
	}
	if err = file.Sync(); err != nil {
		file.Close()
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	// Check after syncing the temporary file, immediately before publication.
	if err := ctx.Err(); err != nil {
		return err
	}
	return os.Rename(name, filepath.Join(s.dir, record.ID+".json"))
}
func (s *RecordStore) get(id string) (Investigation, error) {
	if !recordID.MatchString(id) {
		return Investigation{}, ErrRecordNotFound
	}
	data, err := os.ReadFile(filepath.Join(s.dir, id+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return Investigation{}, ErrRecordNotFound
	}
	if err != nil {
		return Investigation{}, err
	}
	var record Investigation
	if err = json.Unmarshal(data, &record); err != nil || record.ID != id || record.Version < 1 {
		return Investigation{}, ErrInvalidRecord
	}
	return record, nil
}
func (s *RecordStore) Get(id string) (Investigation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.get(id)
}
func (s *RecordStore) Create(record Investigation) (Investigation, error) {
	return s.create(context.Background(), record)
}
func (s *RecordStore) create(ctx context.Context, record Investigation) (Investigation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return Investigation{}, err
	}
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return record, err
	}
	record.ID = "inv-" + hex.EncodeToString(id[:])
	record.Version = 1
	record.CreatedAt = time.Now().UTC()
	record.UpdatedAt = record.CreatedAt
	record.ReviewStatus = "open"
	return record, s.write(ctx, record)
}
func (s *RecordStore) List() ([]Investigation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	records := []Investigation{}
	files, err := os.ReadDir(s.dir)
	if errors.Is(err, os.ErrNotExist) {
		return records, nil
	}
	if err != nil {
		return nil, err
	}
	for _, file := range files {
		id := strings.TrimSuffix(file.Name(), ".json")
		if file.IsDir() || !recordID.MatchString(id) || filepath.Ext(file.Name()) != ".json" {
			continue
		}
		record, err := s.get(id)
		if err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	sort.Slice(records, func(i, j int) bool { return records[i].CreatedAt.After(records[j].CreatedAt) })
	return records, nil
}
func (s *RecordStore) Review(id string, version int, status, notes string) (Investigation, error) {
	if len(notes) > 4000 {
		return Investigation{}, fmt.Errorf("notes exceed 4000 bytes")
	}
	if status != "open" && status != "reviewed" && status != "closed" {
		return Investigation{}, fmt.Errorf("invalid review status")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	record, err := s.get(id)
	if err != nil {
		return record, err
	}
	if version != record.Version {
		return record, ErrRecordConflict
	}
	record.Version++
	record.UpdatedAt = time.Now().UTC()
	record.Notes = notes
	record.ReviewStatus = status
	return record, s.write(context.Background(), record)
}
func (s *Service) Records() *RecordStore { return s.records }

func (s *Service) Investigate(ctx context.Context, request InvestigationRequest) (Investigation, error) {
	if err := ctx.Err(); err != nil {
		return Investigation{}, err
	}
	if strings.TrimSpace(request.Symptom) == "" || len(request.Symptom) > 2000 {
		return Investigation{}, fmt.Errorf("symptom must contain 1 to 2000 bytes")
	}
	if s.records == nil {
		return Investigation{}, fmt.Errorf("operations target not configured")
	}
	if request.ParentID != "" {
		parent, err := s.records.Get(request.ParentID)
		if err != nil {
			return Investigation{}, err
		}
		if parent.Request.SystemID != request.SystemID || parent.Request.Service != request.Service {
			return Investigation{}, fmt.Errorf("parent target mismatch")
		}
	}
	started := time.Now()
	var snapshot Snapshot
	var err error
	source := "live_prometheus"
	digest := ""
	if request.ReportID != "" {
		snapshot, digest, err = ReportSnapshot(request.ReportID, request.Stage)
		if err == nil && (request.SystemID != snapshot.SystemID || request.Service != snapshot.Service) {
			err = fmt.Errorf("report target mismatch")
		}
		request.From = snapshot.From
		request.To = snapshot.To
		source = "archived_experiment"
	} else {
		snapshot, err = s.Snapshot(ctx, request.SystemID, request.Service, request.From, request.To)
	}
	if err != nil {
		return Investigation{}, err
	}
	if err := ctx.Err(); err != nil {
		return Investigation{}, err
	}
	logs := s.Logs(ctx, request.SystemID, request.From, request.To)
	record := Analyze(ctx, snapshot, logs)
	record.Request = request
	record.Source = source
	record.ReportSHA256 = digest
	record.DurationMS = time.Since(started).Milliseconds()
	return s.records.create(ctx, record)
}

func Analyze(ctx context.Context, snapshot Snapshot, logs LogResult) Investigation {
	text, ids := Diagnose(snapshot)
	items := []evidence.Item{}
	limits := []string{"诊断模式为确定性指标与日志分析，外部模型调用为 0。业务 Trace 尚未接入。客户端恢复结果需按消息 ID 验证。"}
	tr := &evidence.TimeRange{From: snapshot.From.Format(time.RFC3339Nano), To: snapshot.To.Format(time.RFC3339Nano)}
	for _, m := range snapshot.Metrics {
		if m.Status != "ok" || m.Value == nil {
			limits = append(limits, m.ID+" "+m.Status)
			continue
		}
		items = append(items, evidence.Item{ID: m.ID, Type: evidence.TypeMetricSample, Source: evidence.SourceMetrics, SourceName: "relayim-prometheus", ResourceID: m.ID, TimeRange: tr, Content: fmt.Sprintf("%s = %g", m.ID, *m.Value), Metadata: map[string]any{"metric_name": m.ID, "query": m.Query, "value": *m.Value, "timestamp": snapshot.To.Format(time.RFC3339Nano)}})
	}
	for _, entry := range logs.Entries {
		items = append(items, evidence.Item{ID: entry.ID, Type: evidence.TypeLogEvent, Source: evidence.SourceLogs, SourceName: "relayim-docker-log-collector", ResourceID: entry.ID, TimeRange: tr, Content: entry.Message, Metadata: map[string]any{"log_id": entry.ID, "timestamp": entry.Timestamp.Format(time.RFC3339Nano), "service": entry.Service, "event": entry.Attributes["event"]}})
		if len(ids) == 3 && entry.Attributes["event"] == "heartbeat_expired" {
			text += " 同一时间窗口的 Kafka 日志还记录了 Route 消费组心跳过期。"
			ids = append(ids, entry.ID)
		}
	}
	if logs.Status != "ok" {
		limits = append(limits, "日志状态 "+logs.Status+" "+logs.Message)
	}
	processed := processor.NewDefault().Process(ctx, items)
	available := map[string]bool{}
	for _, item := range processed.Items {
		available[item.ID] = true
	}
	citations := []string{}
	for _, id := range ids {
		if available[id] {
			citations = append(citations, id)
		}
	}
	return Investigation{Snapshot: snapshot, Logs: logs, Conclusion: text, CitationIDs: citations, Evidence: processed.Items, Limitations: limits, Mode: "deterministic_metrics_logs"}
}
