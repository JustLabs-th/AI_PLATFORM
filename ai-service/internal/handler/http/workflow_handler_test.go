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
