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
