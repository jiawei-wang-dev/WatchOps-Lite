package operations

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	knowledge "github.com/jiawei-wang-dev/WatchOps-Lite/internal/retrieval/knowledge"
)

// RunbookRetriever adds a target boundary to the existing retrieval service.
type RunbookRetriever struct{ Service *knowledge.Service }

func (r RunbookRetriever) HybridRetrieve(ctx context.Context, request knowledge.RetrievalRequest) (knowledge.RetrievalResult, error) {
	filters := map[string]string{}
	for key, value := range request.Filters {
		filters[key] = value
	}
	filters["system_id"] = "relayim"
	filters["category"] = "runbook"
	request.Filters = filters
	return r.Service.HybridRetrieve(ctx, request)
}

func SeedRunbooks(ctx context.Context, service *knowledge.Service, dir string) error {
	if dir == "" {
		dir = "docs/runbooks/relayim"
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("read RelayIM runbooks: %w", err)
	}
	count := 0
	for _, file := range files {
		if file.IsDir() || filepath.Ext(file.Name()) != ".md" {
			continue
		}
		count++
		if count > 32 {
			return fmt.Errorf("at most 32 RelayIM runbooks may be seeded")
		}
		path := filepath.Join(dir, file.Name())
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() || info.Size() > 64<<10 {
			return fmt.Errorf("runbook must be a regular file of at most 64 KiB")
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		_, err = service.Ingest(ctx, knowledge.Document{Title: strings.TrimSuffix(file.Name(), ".md"), Source: "relayim-runbook://" + file.Name(), Content: string(data),
			Metadata: map[string]any{"system_id": "relayim", "service": "message-worker", "category": "runbook", "origin": "maintained_local_document"}})
		if err != nil {
			return fmt.Errorf("seed RelayIM runbook: %w", err)
		}
	}
	if count == 0 {
		return fmt.Errorf("no RelayIM runbooks configured")
	}
	return nil
}
