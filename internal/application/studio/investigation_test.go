package studio

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
)

func TestWorkspaceBoundedEvidence(t *testing.T) {
	s, ok := Find("commerce", "payment")
	if !ok {
		t.Fatal("fixture unavailable")
	}
	at := Selection{Kind: "sample", Span: 30, Point: 22}
	r, err := Sample(s, at, "这时错误率和 P95 怎么了")
	if err != nil {
		t.Fatal(err)
	}
	if r.Source != "simulation" || r.Focus != "10:22" || r.Baseline != "10:21" || len(r.Evidence) != 4 || len(r.Diff) != 4 {
		t.Fatalf("wrong range: %s/%s", r.Focus, r.Baseline)
	}
	for i, want := range [][3]string{{"0.22%", "4.99%", "+4.77 pp"}, {"160 ms", "654 ms", "+494 ms"}, {"42%", "78%", "+36 pp"}} {
		d := r.Diff[i]
		if [3]string{d.Before, d.After, d.Delta} != want || d.Ref != r.Evidence[i].ID || !json.Valid([]byte(r.Evidence[i].Raw)) {
			t.Fatalf("metric %d: %+v", i, d)
		}
	}
	if r.Diff[2].State != "ok" || r.Diff[3].State != "neutral" || r.Diff[3].Limit != "" {
		t.Fatal("CPU and rate were incorrectly classified")
	}
	if len(r.Refs) != 2 || !slices.Contains(r.Refs, "E2") {
		t.Fatal(r.Refs)
	}
	for question, want := range map[string]string{"CPU 是否超限": "78%", "是上游超时吗": "尚不能证明", "它的日志呢": "没有请求日志", "已经恢复了吗": "仍需核实", "错误率峰值是什么时候": "错误率", "吞吐量最高是多少": "吞吐量", "what day is it": "无法直接回答"} {
		q, err := Sample(s, at, question)
		if err != nil || !strings.Contains(q.Title[0], want) || q.Check() != nil || q.Window != r.Window {
			t.Errorf("%q => %q (%v)", question, q.Title[0], err)
		}
	}
	r.Steps[0].Refs = []string{"E404"}
	if !errors.Is(r.Check(), ErrRange) {
		t.Fatal("dangling citation")
	}
	r.Steps[0].Refs = nil
	r.Evidence[1].ID = r.Evidence[0].ID
	if r.Check() == nil {
		t.Fatal("duplicate citation")
	}
}
func TestWindowMatrix(t *testing.T) {
	for _, svc := range Targets() {
		if !Supports(svc.Project, svc.ID, "sample") {
			continue
		}
		for _, span := range []int{15, 30, 60, 180} {
			for _, at := range []int{-15, 0, 20} {
				for _, first := range []int{0, span - 1} {
					sel := Selection{Kind: "sample", Span: span, At: at, First: &first, Point: span}
					r, err := Sample(svc, sel, "对比指标")
					if err != nil || len(r.Series) != span+1 || r.Series[0].T != at-span || r.Series[span].T != at {
						t.Fatalf("%s %+v err=%v", svc.ID, sel, err)
					}
					if first == 0 && (r.Baseline != "" || r.Diff[0].Before != "—" || r.Diff[0].Delta != "—") {
						t.Fatal("invented a baseline")
					}
					if first > 0 && r.Baseline == "" {
						t.Fatal("absent valid baseline")
					}
				}
			}
		}
	}
	s, _ := Find("commerce", "payment")
	bad := 31
	for _, sel := range []Selection{
		{Kind: "sample", Span: 30, Point: 31}, {Kind: "sample", Span: 15, Point: -1},
		{Kind: "sample", Span: 30, Point: 22, First: &bad}, {Kind: "sample", Span: 30, At: 21}, {Kind: "sample", Span: 20},
		{Kind: "delivery_replay"}, {Kind: "manual"}, {},
	} {
		if _, err := Sample(s, sel, "hi"); err == nil {
			t.Fatal("accepted invalid selection", sel)
		}
	}
	f := 22
	r, err := Sample(s, Selection{Kind: "sample", Span: 30, First: &f, Point: 24}, "变化")
	if err != nil || r.Baseline != "10:19 – 10:21" || r.Window != "10:22 – 10:24" {
		t.Fatal("shifted comparison", err)
	}
	if _, ok := Find("messaging", "payment"); ok {
		t.Fatal("cross-project lookup")
	}
}
func TestReplaySourcesAndQuestions(t *testing.T) {
	t.Chdir("../../..")
	raw, err := os.ReadFile("web/replay.json")
	if err != nil {
		t.Fatal(err)
	}
	replay, _ := Find("messaging", "message-worker")
	sel := Selection{Kind: "delivery_replay"}
	other, _ := Find("commerce", "payment")
	if _, err = Replay(context.Background(), other, sel, "?", raw); err == nil {
		t.Fatal("no capability")
	}
	for query, want := range map[string]string{
		"为什么出现重复投递？请对比修复前后的消息与收帧。": "重复入队",
		"Kafka 有几条记录？": "文档",
		"修复如何验证":       "修复前后",
		"现在已经修复了吗":     "无法回答",
	} {
		r, err := Replay(context.Background(), replay, sel, query, raw)
		if err != nil {
			t.Fatal(err)
		}
		if r.Source != "archive" || !strings.Contains(r.Limits[0], "7 天") || !strings.Contains(r.Title[0], want) || r.Check() != nil {
			t.Errorf("%q => %q %q %q", query, r.Title[0], r.Source, r.Limits[0])
		}
		if r.Diff[0].Before != "1" || r.Diff[0].After != "0" || r.Diff[2].Before != "13" || r.Diff[2].After != "12" {
			t.Fatal(r.Diff)
		}
	}
	t.Chdir(t.TempDir())
	if _, err := Replay(context.Background(), replay, sel, "核对", []byte("{}")); err == nil {
		t.Fatal("unverified snapshot")
	}
	r, err := Replay(context.Background(), replay, sel, "Kafka", raw)
	if err != nil || r.Source != "snapshot" || r.Status != "limited" || r.Body[0] == "" {
		t.Errorf("archive without note should not imply a verified note: %v %v", r.Status, err)
	}
}
