package handler

import (
	"encoding/json"
	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/operations"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/config"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/transport/http/dto"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestOperationsCitationSurvivesProcessor(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"status":"success","data":{"resultType":"vector","result":[{"metric":{},"value":[1794820000,"1"]}]}}`))
	}))
	defer backend.Close()
	service, err := operations.New(map[string]config.OperationsTarget{"relayim": {PrometheusURL: backend.URL}})
	if err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	router.POST("/:system", Operations(service, true))
	now := time.Now().UTC()
	query := "?service=message-worker&from=" + now.Add(-time.Minute).Format(time.RFC3339) + "&to=" + now.Format(time.RFC3339)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest("POST", "/relayim"+query, nil))
	if rec.Code != 200 {
		t.Fatal(rec.Body.String())
	}
	var result dto.ChatResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Answer.Evidence) != 10 {
		t.Fatalf("independent metric evidence was collapsed: %+v", result.Answer.Evidence)
	}
	ids := map[string]bool{}
	for _, e := range result.Answer.Evidence {
		ids[e.ID] = true
	}
	for _, c := range result.Answer.Conclusion {
		for _, id := range c.EvidenceIDs {
			if !ids[id] {
				t.Fatal("invalid citation", id)
			}
		}
	}
}
