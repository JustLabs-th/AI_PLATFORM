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
