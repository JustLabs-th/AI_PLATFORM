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

func TestDeepStreamCameraEnvironmentAcceptsNativeGigE(t *testing.T) {
	cfg := &Config{
		FileConfig: FileConfig{Cameras: []CameraConfig{
			{Key: "gige-da5231116", SourceType: "gige_mvs", GigE: &GigECameraConfig{DeviceIP: "10.10.10.2", SerialNumber: "DA5231116"}},
			{Key: "rtsp-1", RtspURL: "rtsp://camera/stream"},
		}},
		SingleIngestV2: true,
	}
	environment, err := deepStreamCameraEnvironment(cfg, []DeepStreamSource{
		{CameraKey: "gige-da5231116", SourceID: 0},
		{CameraKey: "rtsp-1", SourceID: 1},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(environment) != 1 || environment[0] != "AI_CAMERA_RTSP_1=rtsp://camera/stream" {
		t.Fatalf("unexpected camera environment: %v", environment)
	}
}

func TestDeepStreamCameraEnvironmentRejectsGigEWithoutSingleIngest(t *testing.T) {
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{
		{Key: "gige-1", SourceType: "gige_mvs", GigE: &GigECameraConfig{DeviceIP: "10.10.10.2", SerialNumber: "serial"}},
	}}}
	_, err := deepStreamCameraEnvironment(cfg, []DeepStreamSource{{CameraKey: "gige-1"}})
	if err == nil || !strings.Contains(err.Error(), "SINGLE_INGEST_V2") {
		t.Fatalf("expected explicit single-ingest error, got %v", err)
	}
}

func TestPrepareDeepStreamLaunchBuildsEveryModelEngine(t *testing.T) {
	temp := t.TempDir()
	definition := []byte(`{"nodes":[
		{"id":"cam","type":"camera","data":{"tool_key":"camera-1","config":{"camera_key":"cam-a","zones":[{"id":"z","polygon":[[0,0],[1,0],[1,1]]}]}}},
		{"id":"primary","type":"model","data":{"tool_key":"pallet","config":{"track":true}}},
		{"id":"secondary","type":"model","data":{"tool_key":"pose","config":{"stage":"secondary","task":"pose","operate_on":"full_frame","trigger_model":"pallet","trigger_classes":["stacked_pallet"]}}},
		{"id":"event","type":"event","data":{"tool_key":"event-1","config":{"event_type":"safety.test"}}}
	]}`)
	paths := map[string]string{"pallet": filepath.Join(temp, "pallet.pt"), "pose": filepath.Join(temp, "pose.pt")}
	for _, path := range paths {
		if err := os.WriteFile(path, []byte(path), 0600); err != nil {
			t.Fatal(err)
		}
	}
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{{Key: "cam-a", RtspURL: "rtsp://camera"}}}, RuntimeDir: temp, RuntimeFingerprint: "runtime"}
	built := map[string]bool{}
	plan, err := prepareDeepStreamLaunch(context.Background(), cfg, DeploymentDTO{ID: "dep"}, definition, paths, func(_ context.Context, spec UltralyticsEngineSpec) error {
		built[filepath.Base(spec.ModelPath)] = true
		return os.WriteFile(spec.EnginePath, []byte("engine"), 0600)
	})
	if err != nil {
		t.Fatal(err)
	}
	if !built["pallet.pt"] || !built["pose.pt"] || len(plan.Manifest.Models) != 2 {
		t.Fatalf("not every model was prepared: built=%v models=%+v", built, plan.Manifest.Models)
	}
	for _, model := range plan.Manifest.Models {
		if _, err := os.Stat(model.EnginePath); err != nil {
			t.Fatalf("model %s engine missing: %v", model.ToolKey, err)
		}
	}
}
