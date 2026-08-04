package domain

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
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
	EdgeKey           string          `db:"edge_key" json:"edge_key"`
	EdgeName          string          `db:"edge_name" json:"edge_name"`
	SchemaVersion     int             `db:"schema_version" json:"schema_version"`
	PersistenceMode   string          `db:"persistence_mode" json:"persistence_mode"`
	Source            json.RawMessage `db:"source" json:"source"`
	Trace             json.RawMessage `db:"trace" json:"trace"`
	Payload           NullableJSON    `db:"payload" json:"payload,omitempty"`
}

type EventEvidence struct {
	ID          string    `db:"id" json:"id"`
	EventID     string    `db:"event_id" json:"event_id"`
	Kind        string    `db:"kind" json:"kind"`
	Status      string    `db:"status" json:"status"`
	StorageKey  string    `db:"storage_key" json:"-"`
	ContentType string    `db:"content_type" json:"content_type"`
	SizeBytes   int64     `db:"size_bytes" json:"size_bytes"`
	CreatedAt   time.Time `db:"created_at" json:"created_at"`
	URL         string    `json:"url,omitempty"`
}

// NullableJSON is a json.RawMessage that scans a SQL NULL column as nil
// instead of erroring — plain json.RawMessage has no Scanner, so scanning a
// none-mode Event's NULL payload column into it fails with "unsupported
// Scan, storing driver.Value type <nil>". none-mode Events never retain a
// payload (see PersistenceMode), so this is the expected, common case, not
// an edge case.
type NullableJSON json.RawMessage

// MarshalJSON preserves the database JSON payload as a JSON value. Without
// this method, encoding/json sees the defined []byte type and emits Base64,
// making Event API payloads unreadable to the frontend.
func (n NullableJSON) MarshalJSON() ([]byte, error) {
	if len(n) == 0 {
		return []byte("null"), nil
	}
	if !json.Valid(n) {
		return nil, fmt.Errorf("NullableJSON: invalid JSON payload")
	}
	return append([]byte(nil), n...), nil
}

func (n *NullableJSON) Scan(src any) error {
	if src == nil {
		*n = nil
		return nil
	}
	b, ok := src.([]byte)
	if !ok {
		return fmt.Errorf("NullableJSON: unsupported scan type %T", src)
	}
	*n = append(NullableJSON(nil), b...)
	return nil
}

func (n NullableJSON) Value() (driver.Value, error) {
	if len(n) == 0 {
		return nil, nil
	}
	return []byte(n), nil
}

type EventContract struct {
	NodeID          string
	EventType       string
	SchemaVersion   int
	OutputSchema    map[string]any
	PersistenceMode string
	RetentionDays   int
}

// EventTypeSummary is one row of the project-wide schema catalog: a
// distinct (event_type, schema_version, workflow_version_id) combination
// that has actually been ingested, with aggregate counts/timestamps.
// Grouped by workflow_version_id too (not just event_type+schema_version)
// because the field schema is resolved per-version — if two versions ever
// share an event_type+schema_version with different output_schemas,
// callers see both as separate catalog entries rather than one silently
// picking a schema.
type EventTypeSummary struct {
	EventType         string    `db:"event_type" json:"event_type"`
	SchemaVersion     int       `db:"schema_version" json:"schema_version"`
	WorkflowVersionID string    `db:"workflow_version_id" json:"workflow_version_id"`
	Count             int64     `db:"count" json:"count"`
	FirstSeen         time.Time `db:"first_seen" json:"first_seen"`
	LastSeen          time.Time `db:"last_seen" json:"last_seen"`
}

// EventField is one discoverable field of an Event's output_schema, derived
// from JSON Schema's flat "properties"/"required" shape (the only shape
// Event Output authoring produces today — see validatePayload).
type EventField struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	Required bool   `json:"required"`
}

const (
	EventEnvelopeVersionV1 = 1

	EventPersistenceNone          = "none"
	EventPersistenceFullPayload   = "full_payload"
	EventPersistenceAggregateOnly = "aggregate_only"
)
