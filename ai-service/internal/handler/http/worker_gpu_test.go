package http

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"ai-service/internal/hub"
	"ai-service/internal/repository"
	modeluc "ai-service/internal/usecase/model"

	"github.com/danielgtaylor/huma/v2/humatest"
	"github.com/go-chi/chi/v5"
)

type heartbeatRepo struct{ repository.ModelRepository }

func (heartbeatRepo) UpdateWorkerHeartbeat(context.Context, string, string) error { return nil }
func (heartbeatRepo) RenewJobLeases(context.Context, string, []string, bool, time.Duration) error {
	return nil
}
func (heartbeatRepo) ListCancellingJobsForWorker(context.Context, string) ([]string, error) {
	return nil, nil
}

func TestHeartbeatGPUReadingsReachDeviceInfo(t *testing.T) {
	old := serviceToken
	serviceToken = "test-service-token"
	defer func() { serviceToken = old }()

	router := chi.NewMux()
	_, api := humatest.New(t)
	NewWorkerHandler(api, router, modeluc.New(heartbeatRepo{}), nil, nil, nil, "media-bucket", hub.New(), nil, func(*http.Request) bool { return true })

	gpus := []map[string]any{}
	for i := 0; i < 20; i++ { // more than the server keeps
		gpus = append(gpus, map[string]any{
			"index": i, "name": fmt.Sprintf("GPU %d", i), "utilization_pct": 87.0,
			"memory_used_mb": 14000.0, "memory_total_mb": 32607.0, "temperature_c": 71.0,
			"power_w": 412.5, "power_limit_w": 575.0, // fan_pct absent: "[N/A]" on the worker
		})
	}
	body, _ := json.Marshal(map[string]any{
		"status":        "busy",
		"runningJobIds": []string{},
		"deviceInfo":    map[string]any{"device": "cuda", "cuda_available": true, "gpu_count": 1, "gpus": gpus},
	})
	req := httptest.NewRequest(http.MethodPost, "/v1/workers/w-1/heartbeat", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer test-service-token")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("heartbeat -> %d %s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/system/device-info", nil))
	var out struct {
		Data []DeviceInfo `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out.Data) != 1 {
		t.Fatalf("device-info = %s (%v)", rec.Body.String(), err)
	}
	got := out.Data[0]
	if got.WorkerID != "w-1" || len(got.GPUs) != maxReportedGPUs {
		t.Fatalf("worker=%s gpus=%d, want w-1 and %d", got.WorkerID, len(got.GPUs), maxReportedGPUs)
	}
	g := got.GPUs[0]
	if g.TemperatureC == nil || *g.TemperatureC != 71 || g.PowerW == nil || *g.PowerW != 412.5 || g.FanPct != nil {
		t.Fatalf("reading = %+v", g)
	}
}
