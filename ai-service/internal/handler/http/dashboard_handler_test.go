package http

import (
	"ai-service/internal/domain"
	"encoding/json"
	"strings"
	"testing"
)

func TestAdminEdgeDTOCannotExposeRTSPCredentials(t *testing.T) {
	dto := AdminEdgeDTO{
		Edge:    domain.Edge{ID: "edge-1", EdgeKey: "factory-edge"},
		Cameras: []EdgeCameraDTO{{ID: "camera-1", CameraKey: "line-1", Name: "Line 1", Enabled: true}},
	}
	payload, err := json.Marshal(dto)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(payload), "rtsp") || strings.Contains(string(payload), "credential") {
		t.Fatalf("admin Edge DTO leaked a credential-bearing field: %s", payload)
	}
}
