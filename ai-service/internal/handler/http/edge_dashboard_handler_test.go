package http

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEdgeDashboardsRequireEdgeToken(t *testing.T) {
	h := &EdgeDashboardHandler{}
	rec := httptest.NewRecorder()
	h.list(rec, httptest.NewRequest(http.MethodGet, "/v1/edge/dashboards", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("no Edge token = %d, want 401", rec.Code)
	}
}

func TestValidateDashboardDefinitionEdgeDisplay(t *testing.T) {
	ok := `{"schema_version":1,"widgets":[],"edge_display":{"enabled":true,"edge_ids":["3f2a"]}}`
	if err := validateDashboardDefinition(json.RawMessage(ok)); err != nil {
		t.Fatalf("valid edge_display rejected: %v", err)
	}
	many := make([]string, 51)
	for i := range many {
		many[i] = `"e"`
	}
	for name, def := range map[string]string{
		"blank edge id": `{"schema_version":1,"widgets":[],"edge_display":{"enabled":true,"edge_ids":[" "]}}`,
		"too many":      `{"schema_version":1,"widgets":[],"edge_display":{"enabled":true,"edge_ids":[` + strings.Join(many, ",") + `]}}`,
		"wrong type":    `{"schema_version":1,"widgets":[],"edge_display":{"enabled":"yes"}}`,
	} {
		if err := validateDashboardDefinition(json.RawMessage(def)); err == nil {
			t.Errorf("%s: expected rejection", name)
		}
	}
}
