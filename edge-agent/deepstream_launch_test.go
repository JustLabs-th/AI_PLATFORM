package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPrepareDeepStreamLaunchBuildsBatchedEngineWithoutPersistingRTSP(t *testing.T) {
	temp := t.TempDir()
	onnxPath := filepath.Join(temp, "vehicle.onnx")
	if err := os.WriteFile(onnxPath, []byte("onnx"), 0600); err != nil {
		t.Fatal(err)
	}
	definition := []byte(`{"nodes":[
		{"id":"cam1","type":"camera","data":{"tool_key":"camera-1","config":{"camera_key":"cam-a","zones":[{"id":"z1","polygon":[[0,0],[1,0],[1,1]]}]}}},
		{"id":"cam2","type":"camera","data":{"tool_key":"camera-2","config":{"camera_key":"cam-b","zones":[{"id":"z2","polygon":[[0,0],[1,0],[1,1]]}]}}},
		{"id":"model","type":"model","data":{"tool_key":"model-1","config":{"track":true}}},
		{"id":"event","type":"event","data":{"tool_key":"event-1","config":{"event_type":"traffic.vehicle_entered_zone"}}}
	]}`)
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{{Key: "cam-a", RtspURL: "rtsp://secret-a/stream"}, {Key: "cam-b", RtspURL: "rtsp://secret-b/stream"}}}, RuntimeDir: temp, DeepStreamBinary: "/runtime", RuntimeFingerprint: "ds6.3-trt8.5-device"}
	ptPath := filepath.Join(temp, "vehicle.pt")
	if err := os.Rename(onnxPath, ptPath); err != nil {
		t.Fatal(err)
	}
	var builderSpec UltralyticsEngineSpec
	plan, err := prepareDeepStreamLaunch(context.Background(), cfg, DeploymentDTO{ID: "dep-1"}, definition, map[string]string{"model-1": ptPath}, func(_ context.Context, spec UltralyticsEngineSpec) error {
		builderSpec = spec
		return os.WriteFile(spec.EnginePath, []byte("engine"), 0600)
	})
	if err != nil {
		t.Fatal(err)
	}
	if builderSpec.BatchSize != 2 {
		t.Fatalf("expected batch size two, got %+v", builderSpec)
	}
	manifest, err := os.ReadFile(plan.ManifestPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(manifest), "secret-") {
		t.Fatal("manifest persisted an RTSP URL")
	}
	if len(plan.Environment) != 2 || !strings.Contains(strings.Join(plan.Environment, " "), "secret-a") {
		t.Fatalf("expected two process-only camera bindings, got %v", plan.Environment)
	}
}

func TestPrepareDeepStreamLaunchRequiresRuntimeFingerprint(t *testing.T) {
	cfg := &Config{}
	_, err := prepareDeepStreamLaunch(context.Background(), cfg, DeploymentDTO{}, []byte(`{"nodes":[]}`), nil, func(context.Context, UltralyticsEngineSpec) error { return nil })
	if err == nil {
		t.Fatal("expected invalid manifest or missing fingerprint to fail")
	}
}
