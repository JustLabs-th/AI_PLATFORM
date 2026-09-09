package quicksetup

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestGenerateLogicCodeOpenAICompatible(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			t.Fatalf("unexpected path %s", r.URL.Path)
		}
		if got := r.Header.Get("Authorization"); got != "Bearer secret" {
			t.Fatalf("unexpected authorization %q", got)
		}
		var request chatRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Fatal(err)
		}
		if request.ResponseFormat.Type != "json_object" || len(request.Messages) != 2 {
			t.Fatalf("unexpected request: %+v", request)
		}
		w.Header().Set("Content-Type", "application/json")
		response := chatResponse{Choices: []struct {
			Message chatMessage `json:"message"`
		}{
			{Message: chatMessage{Role: "assistant", Content: `{"code":"def main(event):\n    if event.transition != \"entered\":\n        return None\n    return EventLog(payload=event.to_dict(), evidence=Evidence(snapshot=True))","explanation":"entry event","warnings":[]}`}},
		}}
		_ = json.NewEncoder(w).Encode(response)
	}))
	defer server.Close()

	draft := json.RawMessage(`{"nodes":[{"id":"camera","type":"tool","data":{"toolType":"camera","nodeKey":"camera-1","config":{"camera_key":"cam1","rtsp_url":"rtsp://must-not-leak","zones":[{"id":"z1","name":"Zone 1","polygon":[[0,0],[1,0],[1,1]]}]}}}]}`)
	uc := New(server.URL+"/v1", "qwen3.8-27b", 5*time.Second, "secret")
	generated, err := uc.GenerateLogicCode(context.Background(), draft, PackageContext{}, "emit on entry")
	if err != nil {
		t.Fatal(err)
	}
	if generated.Code == "" || generated.Explanation != "entry event" {
		t.Fatalf("unexpected generation: %+v", generated)
	}
}

func TestGenerateLogicCodeRetriesAfterValidationFailure(t *testing.T) {
	attempts := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		var request chatRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Fatal(err)
		}
		if attempts == 2 {
			if len(request.Messages) != 4 || !strings.Contains(request.Messages[3].Content, "unsupported operation: while") {
				t.Fatalf("retry did not include validator feedback: %+v", request.Messages)
			}
		}
		code := "def main(event):\n    while True:\n        pass"
		if attempts == 2 {
			code = "def main(event):\n    if event.class_name != \"chemical\":\n        return None\n    return EventLog(payload=event.to_dict())"
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{
			"message": map[string]any{"role": "assistant", "content": fmt.Sprintf(`{"code":%q,"warnings":[]}`, code)},
		}}})
	}))
	defer server.Close()

	draft := json.RawMessage(`{"nodes":[{"id":"camera","type":"tool","data":{"toolType":"camera","nodeKey":"camera-1","config":{"camera_key":"cam1"}}}]}`)
	uc := New(server.URL+"/v1", "qwen3.8-27b", 5*time.Second, "")
	generated, err := uc.GenerateLogicCode(context.Background(), draft, PackageContext{}, "detect chemicals in ROI")
	if err != nil {
		t.Fatal(err)
	}
	if attempts != 2 || strings.Contains(generated.Code, "while") {
		t.Fatalf("unexpected retry result attempts=%d code=%q", attempts, generated.Code)
	}
}

func TestValidateMetadataLogicRejectsUnsafeCode(t *testing.T) {
	unsafe := []string{
		"import os\n\ndef main(event):\n    return None",
		"def main(event):\n    return open('/etc/passwd').read()",
		"def main(event):\n    while True:\n        pass",
		"def main(event):\n    for index in range(1000000000):\n        pass",
		"import itertools\n\ndef main(event):\n    for item in itertools.cycle(event.models):\n        pass",
		"def main(event):\n    tools.model.predict('model-1', event)",
		"def helper(event):\n    return None\n\ndef main(event):\n    return helper(event)",
	}
	for _, code := range unsafe {
		if validateMetadataLogic(code) {
			t.Fatalf("accepted unsafe code:\n%s", code)
		}
	}
}

func TestValidateMetadataLogicAllowsBoundedDetectionLoop(t *testing.T) {
	code := `def main(event):
    detections = event.models["ocr-model"]["objects"]
    characters = []
    for detection in detections:
        characters.append(detection["class_name"])
    return EventLog(payload={"text": "".join(characters)})`
	if reason := metadataLogicValidationError(code, allowedImportRoots(nil)); reason != "" {
		t.Fatalf("bounded event detection loop rejected: %s", reason)
	}
}

func TestValidateMetadataLogicRejectsLegacyDetectionsField(t *testing.T) {
	code := `def main(event):
    return EventLog(payload={"items": event.models["model-1"]["detections"]})`
	if reason := metadataLogicValidationError(code, allowedImportRoots(nil)); !strings.Contains(reason, "objects") {
		t.Fatalf("expected canonical objects-field error, got %q", reason)
	}
}

func TestMetadataLogicImportsFollowRuntimeLock(t *testing.T) {
	standard := "import math\n\ndef main(event):\n    return None"
	if reason := metadataLogicValidationError(standard, allowedImportRoots(nil)); reason != "" {
		t.Fatalf("standard library import rejected: %s", reason)
	}

	thirdParty := "import cv2\n\ndef main(event):\n    return None"
	if reason := metadataLogicValidationError(thirdParty, allowedImportRoots(nil)); reason == "" {
		t.Fatal("uninstalled third-party import was accepted")
	}
	installed := PackageContext{Installed: []LogicPackage{{Name: "opencv-python-headless", Version: "4.10.0"}}}
	if reason := metadataLogicValidationError(thirdParty, allowedImportRoots(installed.Installed)); reason != "" {
		t.Fatalf("installed package import rejected: %s", reason)
	}
}

func TestLogicRequirementValidationRejectsConfidenceForClassCounts(t *testing.T) {
	prompt := "จับ object ภายใน ROI: chemical >= 1 ส่ง 1 ไปยัง API และถ้าไม่มี case ให้ส่ง 0"
	capabilities := []capabilityNode{
		{NodeKey: "variables-1", ToolType: "variables"},
		{NodeKey: "http-1", ToolType: "http"},
	}
	wrong := `def main(event):
    if event.class_name == "chemical" and event.confidence >= 1.0:
        return EventLog(payload={"value": 1})
    return EventLog(payload={"value": 0})`
	if reason := logicRequirementValidationError(prompt, wrong, capabilities); !strings.Contains(reason, "distinct objects") {
		t.Fatalf("expected class-count semantic rejection, got %q", reason)
	}

	correctShape := `def main(event):
    state_name = "tracks:" + event.camera_key
    tracks = tools.variables.get("variables-1", state_name, {})
    track_id = str(event.track_id)
    if event.transition == "entered":
        tracks[track_id] = event.class_name
    elif event.transition == "exited":
        tracks.pop(track_id, None)
    tools.variables.set("variables-1", state_name, tracks)
    value = 1 if len(tracks) >= 1 else 0
    tools.http.post("http-1", "/", json={"value": value})
    return None`
	if reason := logicRequirementValidationError(prompt, correctShape, capabilities); reason != "" {
		t.Fatalf("valid count/state shape rejected: %s", reason)
	}
}
