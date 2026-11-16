package handler

import (
	"encoding/json"
	"errors"
	"github.com/gin-gonic/gin"
	"github.com/jiawei-wang-dev/WatchOps-Lite/internal/application/operations"
	"net/http"
	"os"
)

type OperationsAPI struct{ Service *operations.Service }

func operationsError(c *gin.Context, err error) {
	status := http.StatusBadRequest
	message := err.Error()
	if errors.Is(err, operations.ErrRecordNotFound) {
		status = 404
	}
	if errors.Is(err, operations.ErrRecordConflict) {
		status = 409
		message = "记录已被更新，请重新加载后再保存"
	}
	var pathError *os.PathError
	if errors.As(err, &pathError) {
		status = 500
		message = "本地调查存储读写失败"
	}
	c.JSON(status, gin.H{"error": message})
}
func (a OperationsAPI) Targets(c *gin.Context) { c.JSON(200, a.Service.Targets()) }
func (a OperationsAPI) List(c *gin.Context) {
	if a.Service.Records() == nil {
		c.JSON(200, []operations.Investigation{})
		return
	}
	records, err := a.Service.Records().List()
	if err != nil {
		operationsError(c, err)
		return
	}
	c.JSON(200, records)
}
func (a OperationsAPI) Create(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16384)
	var request operations.InvestigationRequest
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil {
		c.JSON(400, gin.H{"error": "调查参数格式不正确"})
		return
	}
	record, err := a.Service.Investigate(c.Request.Context(), request)
	if err != nil {
		operationsError(c, err)
		return
	}
	c.JSON(201, record)
}
func (a OperationsAPI) Get(c *gin.Context) {
	if a.Service.Records() == nil {
		c.JSON(404, gin.H{"error": "调查记录未配置"})
		return
	}
	record, err := a.Service.Records().Get(c.Param("id"))
	if err != nil {
		operationsError(c, err)
		return
	}
	c.JSON(200, record)
}
func (a OperationsAPI) Review(c *gin.Context) {
	if a.Service.Records() == nil {
		c.JSON(404, gin.H{"error": "调查记录未配置"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16384)
	var patch struct {
		Version int    `json:"version"`
		Status  string `json:"status"`
		Notes   string `json:"notes"`
	}
	if err := c.ShouldBindJSON(&patch); err != nil {
		c.JSON(400, gin.H{"error": "复核参数格式不正确"})
		return
	}
	record, err := a.Service.Records().Review(c.Param("id"), patch.Version, patch.Status, patch.Notes)
	if err != nil {
		operationsError(c, err)
		return
	}
	c.JSON(200, record)
}
func (a OperationsAPI) Export(c *gin.Context) {
	if a.Service.Records() == nil {
		c.JSON(404, gin.H{"error": "调查记录未配置"})
		return
	}
	record, err := a.Service.Records().Get(c.Param("id"))
	if err != nil {
		operationsError(c, err)
		return
	}
	pack := gin.H{"schema_version": "watchops-evidence-v1", "investigation": record}
	if record.Request.ReportID != "" {
		report, err := operations.ReadExperiment(record.Request.ReportID)
		if err != nil {
			operationsError(c, err)
			return
		}
		if report.SHA256 != record.ReportSHA256 {
			c.JSON(409, gin.H{"error": "原实验报告已变化，请重新回放后导出"})
			return
		}
		pack["experiment"] = report
		// Keep exact source bytes so the exported digest can be independently verified.
		pack["experiment_raw_json"] = report.RawJSON
	}
	c.Header("Content-Disposition", `attachment; filename="`+record.ID+`-evidence.json"`)
	c.JSON(200, pack)
}
func (a OperationsAPI) Reports(c *gin.Context) {
	reports, err := operations.Experiments()
	if err != nil {
		operationsError(c, err)
		return
	}
	c.JSON(200, reports)
}
func (a OperationsAPI) Report(c *gin.Context) {
	report, err := operations.ReadExperiment(c.Param("id"))
	if err != nil {
		operationsError(c, err)
		return
	}
	if c.Query("download") == "true" {
		c.Header("Content-Disposition", `attachment; filename="`+report.ID+`.json"`)
		c.Data(200, "application/json", []byte(report.RawJSON))
		return
	}
	c.JSON(200, report)
}
