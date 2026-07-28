package event

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"time"
)

var (
	ErrInvalid         = errors.New("invalid event")
	ErrUnauthorized    = errors.New("event does not belong to authenticated edge")
	ErrContractMissing = errors.New("published event contract not found")
	ErrConflict        = errors.New("event_id already exists with different identity")
)

type workflowReader interface {
	GetDeployment(ctx context.Context, id string) (*domain.WorkflowDeployment, error)
	GetWorkflowVersionByID(ctx context.Context, id string) (*domain.WorkflowVersion, error)
}

type UseCase struct {
	events    repository.EventRepository
	workflows workflowReader
	now       func() time.Time
}

type IngestResult struct {
	EventID         string `json:"event_id"`
	Accepted        bool   `json:"accepted"`
	Duplicate       bool   `json:"duplicate"`
	PersistenceMode string `json:"persistence_mode"`
	PayloadRetained bool   `json:"payload_retained"`
}

func New(events repository.EventRepository, workflows workflowReader) *UseCase {
	return &UseCase{events: events, workflows: workflows, now: time.Now}
}

func (uc *UseCase) Ingest(ctx context.Context, authenticatedEdge *domain.Edge, envelope domain.EventEnvelopeV1) (*IngestResult, error) {
	if authenticatedEdge == nil || envelope.EventID == "" || envelope.DeploymentID == "" {
		return nil, fmt.Errorf("%w: event_id and deployment_id are required", ErrInvalid)
	}
	if envelope.EnvelopeVersion != domain.EventEnvelopeVersionV1 {
		return nil, fmt.Errorf("%w: unsupported envelope_version", ErrInvalid)
	}
	if envelope.EdgeID != authenticatedEdge.ID {
		return nil, ErrUnauthorized
	}
	now := uc.now().UTC()
	if envelope.OccurredAt.IsZero() || envelope.OccurredAt.After(now.Add(5*time.Minute)) {
		return nil, fmt.Errorf("%w: occurred_at is missing or too far in the future", ErrInvalid)
	}

	deployment, err := uc.workflows.GetDeployment(ctx, envelope.DeploymentID)
	if err != nil {
		return nil, err
	}
	if deployment == nil || deployment.EdgeID != authenticatedEdge.ID || deployment.ProjectID != authenticatedEdge.ProjectID {
		return nil, ErrUnauthorized
	}
	if envelope.ProjectID != deployment.ProjectID || envelope.WorkflowVersionID != deployment.WorkflowVersionID {
		return nil, ErrUnauthorized
	}

	version, err := uc.workflows.GetWorkflowVersionByID(ctx, deployment.WorkflowVersionID)
	if err != nil {
		return nil, err
	}
	if version == nil {
		return nil, ErrContractMissing
	}
	contract, err := eventContract(version.DefinitionJSON, envelope.Source.ToolKey)
	if err != nil {
		return nil, err
	}
	if envelope.EventType != contract.EventType || envelope.SchemaVersion != contract.SchemaVersion {
		return nil, fmt.Errorf("%w: event type or schema version does not match published contract", ErrInvalid)
	}
	if envelope.Source.NodeID != contract.NodeID {
		return nil, fmt.Errorf("%w: source node does not match published contract", ErrInvalid)
	}
	if err := validatePayload(envelope.Payload, contract.OutputSchema); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalid, err)
	}

	source, _ := json.Marshal(envelope.Source)
	trace, _ := json.Marshal(envelope.Trace)
	stored := &domain.WorkflowEvent{
		EventID: envelope.EventID, EventType: envelope.EventType, OccurredAt: envelope.OccurredAt.UTC(),
		ProjectID: envelope.ProjectID, WorkflowVersionID: envelope.WorkflowVersionID,
		DeploymentID: envelope.DeploymentID, EdgeID: envelope.EdgeID,
		SchemaVersion: envelope.SchemaVersion, PersistenceMode: contract.PersistenceMode,
		Source: source, Trace: trace,
	}
	var expiresAt *time.Time
	if contract.PersistenceMode == domain.EventPersistenceFullPayload {
		stored.Payload = append(json.RawMessage(nil), envelope.Payload...)
		expiry := now.Add(time.Duration(contract.RetentionDays) * 24 * time.Hour)
		expiresAt = &expiry
	}

	created, err := uc.events.InsertEvent(ctx, stored, expiresAt)
	if err != nil {
		return nil, err
	}
	if !created {
		existing, getErr := uc.events.GetEvent(ctx, envelope.EventID)
		if getErr != nil {
			return nil, getErr
		}
		if existing == nil || existing.ProjectID != stored.ProjectID || existing.EdgeID != stored.EdgeID ||
			existing.DeploymentID != stored.DeploymentID || existing.EventType != stored.EventType {
			return nil, ErrConflict
		}
	}
	return &IngestResult{
		EventID: envelope.EventID, Accepted: true, Duplicate: !created,
		PersistenceMode: contract.PersistenceMode,
		PayloadRetained: contract.PersistenceMode == domain.EventPersistenceFullPayload,
	}, nil
}

func (uc *UseCase) List(ctx context.Context, projectID, eventType string, limit, offset int) ([]domain.WorkflowEvent, int, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	return uc.events.ListEvents(ctx, projectID, strings.TrimSpace(eventType), limit, offset)
}

func eventContract(definition json.RawMessage, toolKey string) (*domain.EventContract, error) {
	var graph struct {
		Nodes []struct {
			ID   string `json:"id"`
			Type string `json:"type"`
			Data struct {
				ToolKey string         `json:"tool_key"`
				Config  map[string]any `json:"config"`
			} `json:"data"`
		} `json:"nodes"`
	}
	if json.Unmarshal(definition, &graph) != nil {
		return nil, fmt.Errorf("%w: invalid workflow definition", ErrContractMissing)
	}
	for _, node := range graph.Nodes {
		if node.Type != "event" || node.Data.ToolKey != toolKey {
			continue
		}
		config := node.Data.Config
		eventType, _ := config["event_type"].(string)
		schemaVersion, schemaOK := integer(config["schema_version"])
		outputSchema, outputOK := config["output_schema"].(map[string]any)
		mode, _ := config["persistence_mode"].(string)
		retention, retentionOK := integer(config["retention_days"])
		if mode == domain.EventPersistenceNone {
			retention, retentionOK = 0, true
		}
		if eventType == "" || !schemaOK || !outputOK || !retentionOK ||
			(mode != domain.EventPersistenceNone && mode != domain.EventPersistenceFullPayload) {
			return nil, fmt.Errorf("%w: invalid published event configuration", ErrContractMissing)
		}
		return &domain.EventContract{
			NodeID: node.ID, EventType: eventType, SchemaVersion: schemaVersion, OutputSchema: outputSchema,
			PersistenceMode: mode, RetentionDays: retention,
		}, nil
	}
	return nil, ErrContractMissing
}

func validatePayload(raw json.RawMessage, schema map[string]any) error {
	var payload map[string]any
	if len(raw) == 0 || json.Unmarshal(raw, &payload) != nil {
		return errors.New("payload must be a JSON object")
	}
	if required, ok := schema["required"].([]any); ok {
		for _, field := range required {
			name, _ := field.(string)
			if name != "" {
				if _, exists := payload[name]; !exists {
					return fmt.Errorf("payload.%s is required", name)
				}
			}
		}
	}
	properties, _ := schema["properties"].(map[string]any)
	for name, rawRule := range properties {
		value, exists := payload[name]
		if !exists || value == nil {
			continue
		}
		rule, _ := rawRule.(map[string]any)
		expected, _ := rule["type"].(string)
		if expected != "" && !matchesJSONType(value, expected) {
			return fmt.Errorf("payload.%s must be %s", name, expected)
		}
	}
	return nil
}

func matchesJSONType(value any, expected string) bool {
	switch expected {
	case "string":
		_, ok := value.(string)
		return ok
	case "number":
		_, ok := value.(float64)
		return ok
	case "integer":
		number, ok := value.(float64)
		return ok && number == float64(int64(number))
	case "boolean":
		_, ok := value.(bool)
		return ok
	case "object":
		_, ok := value.(map[string]any)
		return ok
	case "array":
		return reflect.TypeOf(value) != nil && reflect.TypeOf(value).Kind() == reflect.Slice
	default:
		return true
	}
}

func integer(value any) (int, bool) {
	number, ok := value.(float64)
	if !ok || number != float64(int(number)) {
		return 0, false
	}
	return int(number), true
}
