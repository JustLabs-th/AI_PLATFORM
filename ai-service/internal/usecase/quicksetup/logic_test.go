package quicksetup

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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

func TestValidateMetadataLogicRejectsUnsafeCode(t *testing.T) {
	unsafe := []string{
		"import os\n\ndef main(event):\n    return None",
		"def main(event):\n    return open('/etc/passwd').read()",
		"def main(event):\n    while True:\n        pass",
		"def main(event):\n    tools.model.predict('model-1', event)",
		"def helper(event):\n    return None\n\ndef main(event):\n    return helper(event)",
	}
	for _, code := range unsafe {
		if validateMetadataLogic(code) {
			t.Fatalf("accepted unsafe code:\n%s", code)
		}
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
