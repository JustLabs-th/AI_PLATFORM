package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestProductionHeartbeatNeverSerializesCameraURL(t *testing.T) {
	request := HeartbeatRequest{Cameras: []CameraStatus{{CameraKey: "cam1", RtspURL: "rtsp://user:password@camera/stream", Status: "streaming"}}}
	data, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "rtsp://") || strings.Contains(string(data), "password") {
		t.Fatalf("heartbeat leaked camera credentials: %s", data)
	}
}

func TestProductionHeartbeatIncludesHealthSections(t *testing.T) {
	request := HeartbeatRequest{Resources: ResourceHealth{RAMTotalBytes: 8 << 30},
		Runtime: RuntimeHealth{ActiveDeployments: 1}, Storage: StorageHealth{EventSpoolItems: 2},
		ToolHealth: []ToolHealth{{ToolKey: "plc-1", Kind: "plc", Status: "healthy"}}}
	data, _ := json.Marshal(request)
	for _, field := range []string{"resources", "runtime", "storage", "tool_health"} {
		if !strings.Contains(string(data), `"`+field+`"`) {
			t.Fatalf("heartbeat missing %s: %s", field, data)
		}
	}
}

func TestRuntimeHealthReportsPipelineMode(t *testing.T) {
	root := t.TempDir()
	cfg := &Config{RuntimeDir: root, EventSpoolDir: root, EvidenceDir: root}
	if got := collectRuntimeHealth(cfg).PipelineMode; got != "per_deployment_v1" {
		t.Fatalf("unexpected default pipeline mode %q", got)
	}
	cfg.SingleIngestV2 = true
	if got := collectRuntimeHealth(cfg).PipelineMode; got != "single_ingest_v2" {
		t.Fatalf("unexpected v2 pipeline mode %q", got)
	}
}
