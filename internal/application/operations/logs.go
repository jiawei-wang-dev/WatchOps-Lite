package operations

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"
	"time"

	logs "github.com/jiawei-wang-dev/WatchOps-Lite/internal/retrieval/logs"
)

type LogBundle struct {
	CollectedAt time.Time    `json:"collected_at"`
	From        time.Time    `json:"from"`
	To          time.Time    `json:"to"`
	Errors      []string     `json:"errors"`
	Entries     []logs.Event `json:"entries"`
}
type LogResult struct {
	Status      string       `json:"status"`
	Message     string       `json:"message"`
	CollectedAt time.Time    `json:"collected_at"`
	Entries     []logs.Event `json:"entries"`
}
type fileLogStore struct{ bundle LogBundle }

func (f fileLogStore) EnsureIndex(context.Context) error { return nil }
func (f fileLogStore) Search(ctx context.Context, q logs.SearchQuery) ([]logs.Event, error) {
	result := []logs.Event{}
	for _, entry := range f.bundle.Entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if entry.Timestamp.Before(q.From) || entry.Timestamp.After(q.To) {
			continue
		}
		if q.Level != "" && entry.Level != q.Level {
			continue
		}
		matched := true
		for _, word := range q.Keywords {
			if !strings.Contains(strings.ToLower(entry.Message), strings.ToLower(word)) {
				matched = false
			}
		}
		if matched {
			result = append(result, entry)
		}
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Timestamp.Before(result[j].Timestamp) })
	if len(result) > q.Limit {
		result = result[len(result)-q.Limit:]
	}
	return result, nil
}
func readJSONFile(path string, dst any) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if info.Size() > 8<<20 {
		return fmt.Errorf("archive exceeds 8 MiB")
	}
	return json.NewDecoder(io.LimitReader(file, 8<<20)).Decode(dst)
}
func (s *Service) Logs(ctx context.Context, id string, from, to time.Time) LogResult {
	result := LogResult{Status: "unavailable", Entries: []logs.Event{}, Message: "本地日志采集尚未就绪，请运行采集器。"}
	target, ok := s.targets[id]
	if !ok {
		return result
	}
	var bundle LogBundle
	if err := readJSONFile(target.LogFile, &bundle); err != nil {
		return result
	}
	if bundle.CollectedAt.IsZero() || bundle.From.IsZero() || bundle.To.Before(bundle.From) {
		result.Message = "日志归档缺少有效覆盖范围"
		return result
	}
	result.CollectedAt = bundle.CollectedAt
	service, _ := logs.NewService(fileLogStore{bundle})
	entries, err := service.Search(ctx, logs.SearchQuery{Service: "relayim", From: from, To: to, Limit: 100})
	if err != nil {
		result.Message = "日志查询失败"
		return result
	}
	result.Entries = entries
	result.Status = "ok"
	result.Message = "已匹配时间窗口内的真实容器日志"
	if len(entries) == 0 {
		result.Status = "no_data"
		result.Message = "时间窗口内没有匹配的运行事件"
	}
	if to.After(bundle.To.Add(30*time.Second)) || from.Before(bundle.From) || len(bundle.Errors) > 0 {
		result.Status = "partial"
		result.Message = "采集覆盖不完整，不能据此推断没有发生错误"
	}
	if to.After(time.Now().Add(-time.Minute)) && time.Since(bundle.CollectedAt) > time.Minute {
		result.Status = "stale"
		result.Message = "日志采集已超过一分钟未更新"
	}
	return result
}
