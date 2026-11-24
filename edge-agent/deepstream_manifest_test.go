package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func deepStreamDefinition() []byte {
	return []byte(`{"schema_version":1,"nodes":[
		{"id":"camera-node","type":"tool","data":{"toolType":"camera","tool_key":"camera-1","config":{"camera_key":"cam1","rtsp_url":"rtsp://secret@camera/stream","zones":[{"id":"entrance","name":"Entrance","polygon":[[0.1,0.2],[0.9,0.2],[0.8,0.9]]}]}}},
		{"id":"model-node","type":"tool","data":{"toolType":"model","tool_key":"model-1","config":{"track":true,"confidence":0.6,"iou":0.4,"max_det":100,"class_names":["chemical","chemical-powder","powder"]}}},
		{"id":"event-node","type":"tool","data":{"toolType":"event","tool_key":"event-1","config":{"event_type":"traffic.vehicle_entered_zone","schema_version":1,"persistence_mode":"full_payload"}}}
	]}`)
}

func TestCompileDeepStreamManifestProducesNonSecretContract(t *testing.T) {
	d := DeploymentDTO{ID: "deployment-1", ProjectID: "project-1", WorkflowVersionID: "version-1", EdgeID: "edge-1"}
	manifest, err := compileDeepStreamManifest(deepStreamDefinition(), d, map[string]string{"model-1": "/models/model-v1.pt"})
	if err != nil {
		t.Fatal(err)
	}
	if len(manifest.Sources) != 1 || manifest.Sources[0].CameraKey != "cam1" || manifest.Inference.Precision != "fp16" || manifest.Event.EventType != "traffic.vehicle_entered_zone" {
		t.Fatalf("unexpected manifest: %+v", manifest)
	}
	if manifest.Inference.EnginePath != "/models/model-v1.batch1.fp16.engine" {
		t.Fatalf("unexpected engine path %q", manifest.Inference.EnginePath)
	}
	if len(manifest.Inference.ClassNames) != 3 || manifest.Inference.ClassNames[2] != "powder" || len(manifest.Event.Classes) != 3 {
		t.Fatalf("model class contract was lost: %+v", manifest.Inference.ClassNames)
	}
	encoded, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "rtsp://") || strings.Contains(string(encoded), "secret") {
		t.Fatalf("manifest leaked camera credentials: %s", encoded)
	}
}

func TestCompileDeepStreamManifestSupportsMultipleCameras(t *testing.T) {
	var definition map[string]any
	if err := json.Unmarshal(deepStreamDefinition(), &definition); err != nil {
		t.Fatal(err)
	}
	nodes := definition["nodes"].([]any)
	var secondCamera map[string]any
	if err := json.Unmarshal([]byte(`{"id":"camera-node-2","type":"tool","data":{"toolType":"camera","tool_key":"camera-2","config":{"camera_key":"cam2","zones":[{"id":"exit","name":"Exit","polygon":[[0.2,0.2],[0.8,0.2],[0.5,0.8]]}]}}}`), &secondCamera); err != nil {
		t.Fatal(err)
	}
	definition["nodes"] = append(nodes, secondCamera)
	encoded, err := json.Marshal(definition)
	if err != nil {
		t.Fatal(err)
	}
	manifest, err := compileDeepStreamManifest(encoded, DeploymentDTO{}, map[string]string{"model-1": "/models/model-v1.pt"})
	if err != nil {
		t.Fatal(err)
	}
	if len(manifest.Sources) != 2 || manifest.Sources[0].SourceID != 0 || manifest.Sources[1].SourceID != 1 || manifest.Sources[1].CameraKey != "cam2" {
		t.Fatalf("unexpected sources: %+v", manifest.Sources)
	}
}

func TestCompileDeepStreamManifestSupportsDetectToPoseCascade(t *testing.T) {
	definition := []byte(`{"schema_version":1,"nodes":[
		{"id":"camera","type":"camera","data":{"tool_key":"camera-1","config":{"camera_key":"cam1","zones":[{"id":"z1","polygon":[[0,0],[1,0],[1,1]]}]}}},
		{"id":"pallet","type":"model","data":{"tool_key":"pallet-detector","config":{"stage":"primary","task":"detect","track":true}}},
		{"id":"pose","type":"model","data":{"tool_key":"person-pose","config":{"stage":"secondary","task":"pose","operate_on":"full_frame","trigger_model":"pallet-detector","trigger_classes":["stacked_pallet"],"activation_ms":7000}}},
		{"id":"event","type":"event","data":{"tool_key":"event-1","config":{"event_type":"safety.manual_pallet_move"}}}
	]}`)
	manifest, err := compileDeepStreamManifest(definition, DeploymentDTO{}, map[string]string{
		"pallet-detector": "/models/pallet.pt", "person-pose": "/models/pose.pt",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(manifest.Models) != 2 {
		t.Fatalf("expected two models, got %+v", manifest.Models)
	}
	if manifest.Inference.ToolKey != "pallet-detector" || manifest.Models[1].Task != "pose" || manifest.Models[1].Stage != "secondary" {
		t.Fatalf("unexpected cascade contract: %+v", manifest)
	}
	if manifest.Models[1].OperateOn != "full_frame" || manifest.Models[1].TriggerModel != "pallet-detector" || manifest.Models[1].ActivationMS != 7000 {
		t.Fatalf("secondary trigger contract was lost: %+v", manifest.Models[1])
	}
}

func TestCompileDeepStreamManifestSupportsPrimaryPose(t *testing.T) {
	definition := []byte(`{"schema_version":1,"nodes":[
		{"id":"camera","type":"camera","data":{"tool_key":"camera-1","config":{"camera_key":"cam1","zones":[{"id":"z1","polygon":[[0,0],[1,0],[1,1]]}]}}},
		{"id":"pose","type":"model","data":{"tool_key":"person-pose","config":{"stage":"primary","task":"pose","track":true}}},
		{"id":"event","type":"event","data":{"tool_key":"event-1","config":{"event_type":"safety.pose"}}}
	]}`)
	manifest, err := compileDeepStreamManifest(definition, DeploymentDTO{}, map[string]string{"person-pose": "/models/pose.pt"})
	if err != nil {
		t.Fatal(err)
	}
	if len(manifest.Models) != 1 || manifest.Models[0].Task != "pose" || manifest.Models[0].Stage != "primary" || manifest.Inference.ToolKey != "person-pose" {
		t.Fatalf("primary pose contract was lost: %+v", manifest.Models)
	}
	if manifest.Tracker.Enabled {
		t.Fatal("tracking must stay off for a pose primary even if the definition asks for it")
	}
}

func TestCompileDeepStreamManifestEveryNFrames(t *testing.T) {
	build := func(config string) DeepStreamModel {
		t.Helper()
		definition := []byte(`{"schema_version":1,"nodes":[
			{"id":"camera","type":"camera","data":{"tool_key":"camera-1","config":{"camera_key":"cam1","zones":[{"id":"z1","polygon":[[0,0],[1,0],[1,1]]}]}}},
			{"id":"model","type":"model","data":{"tool_key":"model-1","config":` + config + `}},
			{"id":"event","type":"event","data":{"tool_key":"event-1","config":{"event_type":"safety.test"}}}
		]}`)
		manifest, err := compileDeepStreamManifest(definition, DeploymentDTO{}, map[string]string{"model-1": "/models/m.pt"})
		if err != nil {
			t.Fatal(err)
		}
		return manifest.Models[0]
	}
	// Run on 1 of N frames means nvinfer skips N-1 batches between inferences.
	for config, want := range map[string]int{
		`{}`: 0, `{"every_n_frames":1}`: 0, `{"every_n_frames":3}`: 2, `{"every_n_frames":30}`: 29,
		`{"every_n_frames":0}`: 0, `{"every_n_frames":500}`: 29,
	} {
		if got := build(config).Interval; got != want {
			t.Fatalf("config %s: interval = %d, want %d", config, got, want)
		}
	}
}

func TestCompileDeepStreamManifestRejectsONNXAndAllowsTrackingDisabled(t *testing.T) {
	d := DeploymentDTO{ID: "deployment-1"}
	if _, err := compileDeepStreamManifest(deepStreamDefinition(), d, map[string]string{"model-1": "/models/model-v1.onnx"}); err == nil || !strings.Contains(err.Error(), "PyTorch") {
		t.Fatalf("expected PyTorch error, got %v", err)
	}
	definition := strings.Replace(string(deepStreamDefinition()), `"track":true`, `"track":false`, 1)
	manifest, err := compileDeepStreamManifest([]byte(definition), d, map[string]string{"model-1": "/models/model-v1.pt"})
	if err != nil {
		t.Fatalf("tracking-disabled metadata workflow was rejected: %v", err)
	}
	if manifest.Tracker.Enabled {
		t.Fatal("tracker must remain disabled when the primary model disables tracking")
	}
}

func TestCompileDeepStreamManifestRejectsInvalidZone(t *testing.T) {
	definition := strings.Replace(string(deepStreamDefinition()), `[[0.1,0.2],[0.9,0.2],[0.8,0.9]]`, `[[0.1,0.2],[1.2,0.2]]`, 1)
	_, err := compileDeepStreamManifest([]byte(definition), DeploymentDTO{}, map[string]string{"model-1": "/models/model-v1.pt"})
	if err == nil {
		t.Fatal("expected invalid zone to fail")
	}
}
