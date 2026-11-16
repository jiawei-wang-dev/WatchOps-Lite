package operations

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
)

var reportID = regexp.MustCompile(`^relayim-[a-zA-Z0-9-]+$`)

const reportDir = "data/experiments"

type Experiment struct {
	ID      string         `json:"id"`
	SHA256  string         `json:"sha256"`
	Report  map[string]any `json:"report"`
	RawJSON string         `json:"-"`
}

func ReadExperiment(id string) (Experiment, error) {
	if !reportID.MatchString(id) {
		return Experiment{}, ErrRecordNotFound
	}
	file := filepath.Join(reportDir, id+".json")
	info, err := os.Lstat(file)
	if err != nil {
		return Experiment{}, ErrRecordNotFound
	}
	if !info.Mode().IsRegular() || info.Size() > 8<<20 {
		return Experiment{}, fmt.Errorf("invalid report file")
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return Experiment{}, err
	}
	var report map[string]any
	if err = json.Unmarshal(data, &report); err != nil {
		return Experiment{}, err
	}
	sum := sha256.Sum256(data)
	return Experiment{ID: id, SHA256: hex.EncodeToString(sum[:]), Report: report, RawJSON: string(data)}, nil
}
func Experiments() ([]Experiment, error) {
	files, err := os.ReadDir(reportDir)
	if os.IsNotExist(err) {
		return []Experiment{}, nil
	}
	if err != nil {
		return nil, err
	}
	reports := []Experiment{}
	for _, file := range files {
		if filepath.Ext(file.Name()) != ".json" {
			continue
		}
		id := file.Name()[:len(file.Name())-5]
		if !reportID.MatchString(id) {
			continue
		}
		report, err := ReadExperiment(id)
		if err != nil {
			return nil, err
		}
		reports = append(reports, report)
	}
	sort.Slice(reports, func(i, j int) bool {
		a, _ := reports[i].Report["started_at"].(string)
		b, _ := reports[j].Report["started_at"].(string)
		if a == b {
			return reports[i].ID < reports[j].ID
		}
		return a > b
	})
	return reports, nil
}
func ReportSnapshot(id, stage string) (Snapshot, string, error) {
	report, err := ReadExperiment(id)
	if err != nil {
		return Snapshot{}, "", err
	}
	key := ""
	switch stage {
	case "fault":
		key = "fault_snapshot"
	case "recovery":
		key = "recovery_snapshot"
	default:
		return Snapshot{}, "", fmt.Errorf("stage must be fault or recovery")
	}
	wrapper, ok := report.Report[key].(map[string]any)
	if !ok {
		return Snapshot{}, "", fmt.Errorf("report has no snapshot for stage")
	}
	data, err := json.Marshal(wrapper["body"])
	if err != nil {
		return Snapshot{}, "", err
	}
	var snapshot Snapshot
	if err = json.Unmarshal(data, &snapshot); err != nil {
		return snapshot, "", err
	}
	if snapshot.SystemID != "relayim" || snapshot.Service != "message-worker" || snapshot.From.IsZero() || !snapshot.To.After(snapshot.From) {
		return snapshot, "", fmt.Errorf("invalid archived snapshot")
	}
	return snapshot, report.SHA256, nil
}
