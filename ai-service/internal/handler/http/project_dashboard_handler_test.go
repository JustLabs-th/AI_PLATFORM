package http

import (
	"encoding/json"
	"testing"
)

func TestValidateDashboardDefinition(t *testing.T) {
	if err := validateDashboardDefinition(json.RawMessage(`{"schema_version":1,"widgets":[]}`)); err != nil {
		t.Fatal(err)
	}
	if err := validateDashboardDefinition(json.RawMessage(`{"schema_version":2,"widgets":[]}`)); err == nil {
		t.Fatal("expected unsupported schema to fail")
	}
	widgets := make([]map[string]any, 51)
	for i := range widgets {
		widgets[i] = map[string]any{"id": i}
	}
	raw, _ := json.Marshal(map[string]any{"schema_version": 1, "widgets": widgets})
	if err := validateDashboardDefinition(raw); err == nil {
		t.Fatal("expected widget limit to fail")
	}
}
