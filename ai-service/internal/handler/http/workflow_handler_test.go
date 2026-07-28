package http

import (
	"encoding/json"
	"testing"
)

func TestValidateEventToolConfig(t *testing.T) {
	valid := map[string]any{
		"event_type":       "safety.person_detected",
		"schema_version":   float64(1),
		"output_schema":    map[string]any{"type": "object", "properties": map[string]any{}},
		"persistence_mode": "full_payload",
		"retention_days":   float64(30),
	}
	if errors := validateEventToolConfig("event-1", valid); len(errors) != 0 {
		t.Fatalf("expected valid config, got %#v", errors)
	}

	invalid := map[string]any{
		"event_type":       "Bad Event",
		"schema_version":   float64(0),
		"output_schema":    map[string]any{"type": "array"},
		"persistence_mode": "forever",
	}
	if errors := validateEventToolConfig("event-1", invalid); len(errors) != 4 {
		encoded, _ := json.Marshal(errors)
		t.Fatalf("expected 4 validation errors, got %d: %s", len(errors), encoded)
	}
}

func TestValidateCameraToolConfigRejectsPlaintextCredentials(t *testing.T) {
	errors := validateCameraToolConfig("camera-1", map[string]any{
		"connection_mode": "direct_rtsp",
		"rtsp_url":        "rtsp://admin:password@camera.local/stream",
	})
	if len(errors) != 1 || errors[0].Code != "plaintext_secret" {
		t.Fatalf("expected plaintext_secret error, got %#v", errors)
	}

	errors = validateCameraToolConfig("camera-1", map[string]any{
		"connection_mode": "direct_rtsp",
		"rtsp_url":        "rtsp://${CAMERA_USER}:${CAMERA_PASSWORD}@camera.local/stream",
	})
	if len(errors) != 0 {
		t.Fatalf("secret bindings must be allowed, got %#v", errors)
	}
}

func TestValidateDraftSecretsRecognizesReactFlowToolNodes(t *testing.T) {
	definition := []byte(`{"nodes":[{"id":"camera-node","type":"tool","data":{"kind":"tool","toolType":"camera","config":{"connection_mode":"direct_rtsp","rtsp_url":"rtsp://admin:password@camera.local/stream"}}}]}`)
	errors := validateDraftSecrets(definition)
	if len(errors) != 1 || errors[0].Code != "plaintext_secret" {
		t.Fatalf("expected plaintext secret rejection, got %#v", errors)
	}
}
