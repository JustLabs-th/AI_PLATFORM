package domain

import (
	"encoding/json"
	"time"
)

// EventEnvelopeV1 is the immutable cross-service contract emitted by an Edge
// Workflow. The AI Service applies the published Event Tool contract before
// accepting or retaining Payload.
type EventEnvelopeV1 struct {
	EnvelopeVersion   int             `json:"envelope_version"`
	EventID           string          `json:"event_id"`
	EventType         string          `json:"event_type"`
	OccurredAt        time.Time       `json:"occurred_at"`
	ProjectID         string          `json:"project_id"`
	WorkflowVersionID string          `json:"workflow_version_id"`
	DeploymentID      string          `json:"deployment_id"`
	EdgeID            string          `json:"edge_id"`
	SchemaVersion     int             `json:"schema_version"`
	PersistenceMode   string          `json:"persistence_mode"`
	Source            EventSource     `json:"source"`
	Trace             EventTrace      `json:"trace,omitempty"`
	Payload           json.RawMessage `json:"payload,omitempty"`
}

type EventSource struct {
	NodeID   string  `json:"node_id"`
	ToolKey  string  `json:"tool_key"`
	CameraID *string `json:"camera_id,omitempty"`
}

type EventTrace struct {
	TraceID string `json:"trace_id,omitempty"`
	SpanID  string `json:"span_id,omitempty"`
}

// WorkflowEvent is the server-side persisted Event record. Payload is nil
// whenever the published Event Tool uses persistence mode "none".
type WorkflowEvent struct {
	EventID           string          `db:"event_id" json:"event_id"`
	EventType         string          `db:"event_type" json:"event_type"`
	OccurredAt        time.Time       `db:"occurred_at" json:"occurred_at"`
	ReceivedAt        time.Time       `db:"received_at" json:"received_at"`
	ProjectID         string          `db:"project_id" json:"project_id"`
	WorkflowVersionID string          `db:"workflow_version_id" json:"workflow_version_id"`
	DeploymentID      string          `db:"deployment_id" json:"deployment_id"`
	EdgeID            string          `db:"edge_id" json:"edge_id"`
	SchemaVersion     int             `db:"schema_version" json:"schema_version"`
	PersistenceMode   string          `db:"persistence_mode" json:"persistence_mode"`
	Source            json.RawMessage `db:"source" json:"source"`
	Trace             json.RawMessage `db:"trace" json:"trace"`
	Payload           json.RawMessage `db:"payload" json:"payload,omitempty"`
}

type EventContract struct {
	NodeID          string
	EventType       string
	SchemaVersion   int
	OutputSchema    map[string]any
	PersistenceMode string
	RetentionDays   int
}

const (
	EventEnvelopeVersionV1 = 1

	EventPersistenceNone          = "none"
	EventPersistenceFullPayload   = "full_payload"
	EventPersistenceAggregateOnly = "aggregate_only"
)
