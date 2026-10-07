package domain

import (
	"encoding/json"
	"time"
)

type ProjectDashboard struct {
	ID          string          `db:"id" json:"id"`
	ProjectID   string          `db:"project_id" json:"project_id"`
	Name        string          `db:"name" json:"name"`
	Description string          `db:"description" json:"description"`
	Definition  json.RawMessage `db:"definition" json:"definition"`
	CreatedBy   string          `db:"created_by" json:"created_by"`
	UpdatedBy   string          `db:"updated_by" json:"updated_by"`
	CreatedAt   time.Time       `db:"created_at" json:"created_at"`
	UpdatedAt   time.Time       `db:"updated_at" json:"updated_at"`
}

type EventAnalyticsFilter struct {
	Field    string `json:"field"`
	Operator string `json:"operator"`
	Value    any    `json:"value"`
}

type EventAnalyticsQuery struct {
	EventType     string                 `json:"event_type,omitempty"`
	SchemaVersion int                    `json:"schema_version,omitempty"`
	Measure       string                 `json:"measure"`
	MeasureField  string                 `json:"measure_field,omitempty"`
	Dimension     string                 `json:"dimension,omitempty"`
	TimeBucket    string                 `json:"time_bucket,omitempty"`
	Start         time.Time              `json:"start"`
	End           time.Time              `json:"end"`
	Filters       []EventAnalyticsFilter `json:"filters,omitempty"`
	Limit         int                    `json:"limit,omitempty"`
}

type EventAnalyticsPoint struct {
	Key   string  `db:"key" json:"key"`
	Value float64 `db:"value" json:"value"`
}

// DashboardEdgeDisplay is the optional "show on Edge" part of a dashboard
// definition (definition.edge_display). EdgeIDs empty means every Edge of
// the project.
type DashboardEdgeDisplay struct {
	Enabled bool     `json:"enabled"`
	EdgeIDs []string `json:"edge_ids,omitempty"`
}

// ShownOnEdge reports whether a dashboard definition asks to be rendered on
// the given Edge.
func ShownOnEdge(definition json.RawMessage, edgeID string) bool {
	var def struct {
		EdgeDisplay *DashboardEdgeDisplay `json:"edge_display"`
	}
	if json.Unmarshal(definition, &def) != nil || def.EdgeDisplay == nil || !def.EdgeDisplay.Enabled {
		return false
	}
	if len(def.EdgeDisplay.EdgeIDs) == 0 {
		return true
	}
	for _, id := range def.EdgeDisplay.EdgeIDs {
		if id == edgeID {
			return true
		}
	}
	return false
}
