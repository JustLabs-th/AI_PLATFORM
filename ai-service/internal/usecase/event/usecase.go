package event

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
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
	storage   ObjectDeleter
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
	if deployment == nil || deployment.EdgeID != authenticatedEdge.ID || deployment.ProjectID != authenticatedEdge.AssignedProjectID() {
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
		stored.Payload = append(domain.NullableJSON(nil), envelope.Payload...)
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

// PurgeExpired deletes every retained-payload Event past its retention
// window and returns how many Events were removed. Evidence objects (snapshot,
// crop, video) are deleted from object storage first; the evidence rows would
// otherwise vanish by cascade and leave the files orphaned.
func (uc *UseCase) PurgeExpired(ctx context.Context) (int64, error) {
	if err := uc.purgeExpiredEvidence(ctx); err != nil {
		// Keep the Events (and their evidence rows) so the next sweep retries.
		return 0, err
	}
	return uc.events.PurgeExpiredEvents(ctx)
}

// ObjectDeleter is the object-storage subset the sweeper needs (satisfied by *storage.S3).
type ObjectDeleter interface {
	Delete(ctx context.Context, key string) error
}

// SetEvidenceStorage enables deleting evidence objects during retention sweeps.
// Without it only database rows are purged.
func (uc *UseCase) SetEvidenceStorage(storage ObjectDeleter) { uc.storage = storage }

const evidencePurgeBatch = 200

func (uc *UseCase) purgeExpiredEvidence(ctx context.Context) error {
	if uc.storage == nil {
		return nil
	}
	for {
		batch, err := uc.events.ListExpiredEvidence(ctx, evidencePurgeBatch)
		if err != nil {
			return fmt.Errorf("list expired evidence: %w", err)
		}
		if len(batch) == 0 {
			return nil
		}
		ids := make([]string, 0, len(batch))
		for _, item := range batch {
			if item.StorageKey != "" {
				if err := uc.storage.Delete(ctx, item.StorageKey); err != nil {
					return fmt.Errorf("delete evidence object %s: %w", item.ID, err)
				}
			}
			ids = append(ids, item.ID)
		}
		if err := uc.events.DeleteEventEvidence(ctx, ids); err != nil {
			return fmt.Errorf("delete evidence rows: %w", err)
		}
	}
}

// RunRetentionSweeper periodically purges expired Events until ctx is
// canceled. Mirrors hub.LivePreviewHub.RunSweeper's ticker-loop shape — the
// established pattern in this codebase for a simple periodic background job.
func (uc *UseCase) RunRetentionSweeper(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			deleted, err := uc.PurgeExpired(ctx)
			if err != nil {
				log.Printf("[event] retention sweep failed: %v", err)
				continue
			}
			if deleted > 0 {
				log.Printf("[event] retention sweep purged %d expired event(s)", deleted)
			}
		}
	}
}

func (uc *UseCase) List(ctx context.Context, projectID, eventType, cameraKey, edgeKey string, limit, offset int) ([]domain.WorkflowEvent, int, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	return uc.events.ListEvents(ctx, projectID, strings.TrimSpace(eventType), strings.TrimSpace(cameraKey), strings.TrimSpace(edgeKey), limit, offset)
}

func (uc *UseCase) Get(ctx context.Context, eventID string) (*domain.WorkflowEvent, error) {
	return uc.events.GetEvent(ctx, eventID)
}

func (uc *UseCase) SaveEvidence(ctx context.Context, evidence *domain.EventEvidence) error {
	return uc.events.UpsertEventEvidence(ctx, evidence)
}

func (uc *UseCase) ListEvidence(ctx context.Context, eventID string) ([]domain.EventEvidence, error) {
	return uc.events.ListEventEvidence(ctx, eventID)
}

type eventGraphNode struct {
	ID   string `json:"id"`
	Type string `json:"type"`
	Data struct {
		ToolType string         `json:"toolType"`
		ToolKey  string         `json:"tool_key"`
		Config   map[string]any `json:"config"`
	} `json:"data"`
}

// nodeType returns the node's specific type ("event", "camera", ...),
// preferring data.toolType over the top-level type — the real Workflow
// editor UI always sets the top-level type to the generic React Flow
// wrapper "tool" and puts the real type in data.toolType; only
// hand-authored definitions set the top-level type directly. Without this,
// findEventNode never matches a real UI-authored Event node, and ingestion
// for every such Workflow fails with ErrContractMissing.
func (n eventGraphNode) nodeType() string {
	if n.Data.ToolType != "" {
		return n.Data.ToolType
	}
	return n.Type
}

// findEventNode scans a published definition's "event"-type nodes and
// returns the contract for the first one match selects. Shared by
// eventContract (matched by tool_key, used during ingestion — the envelope
// carries the emitting node's tool_key) and eventContractByType (matched by
// event_type+schema_version, used by the schema catalog which has no
// tool_key to go on).
func findEventNode(definition json.RawMessage, match func(node eventGraphNode) bool) (*domain.EventContract, error) {
	var graph struct {
		Nodes []eventGraphNode `json:"nodes"`
	}
	if json.Unmarshal(definition, &graph) != nil {
		return nil, fmt.Errorf("%w: invalid workflow definition", ErrContractMissing)
	}
	for _, node := range graph.Nodes {
		if node.nodeType() != "event" || !match(node) {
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

func eventContract(definition json.RawMessage, toolKey string) (*domain.EventContract, error) {
	return findEventNode(definition, func(node eventGraphNode) bool {
		return node.Data.ToolKey == toolKey
	})
}

// eventContractByType finds an event node by its published event_type +
// schema_version rather than tool_key — used by the schema catalog, which
// only knows what's actually been ingested (event_type/schema_version),
// never the authoring-time tool_key.
func eventContractByType(definition json.RawMessage, eventType string, schemaVersion int) (*domain.EventContract, error) {
	return findEventNode(definition, func(node eventGraphNode) bool {
		et, _ := node.Data.Config["event_type"].(string)
		sv, _ := integer(node.Data.Config["schema_version"])
		return et == eventType && sv == schemaVersion
	})
}

// eventFieldsFromSchema flattens a JSON-Schema-shaped output_schema's flat
// "properties"/"required" (the only shape Event Output authoring produces
// today — see validatePayload) into a discoverable field list. Returns an
// empty, non-nil slice for a schema with no declared properties.
func eventFieldsFromSchema(schema map[string]any) []domain.EventField {
	required := map[string]bool{}
	if list, ok := schema["required"].([]any); ok {
		for _, v := range list {
			if name, _ := v.(string); name != "" {
				required[name] = true
			}
		}
	}
	properties, _ := schema["properties"].(map[string]any)
	fields := make([]domain.EventField, 0, len(properties))
	for name, rawRule := range properties {
		rule, _ := rawRule.(map[string]any)
		fieldType, _ := rule["type"].(string)
		fields = append(fields, domain.EventField{Name: name, Type: fieldType, Required: required[name]})
	}
	return fields
}

// ListEventTypeCatalog returns the project-wide schema catalog: every
// distinct Event type/schema_version actually ingested, with its
// discoverable fields resolved from the owning published version.
func (uc *UseCase) ListEventTypeCatalog(ctx context.Context, projectID string) ([]CatalogEntry, error) {
	summaries, err := uc.events.ListEventTypeSummaries(ctx, projectID)
	if err != nil {
		return nil, err
	}
	entries := make([]CatalogEntry, 0, len(summaries))
	for _, s := range summaries {
		fields, err := uc.discoverFieldsForVersion(ctx, s.WorkflowVersionID, s.EventType, s.SchemaVersion)
		if err != nil {
			return nil, err
		}
		entries = append(entries, CatalogEntry{EventTypeSummary: s, Fields: fields})
	}
	return entries, nil
}

// DiscoverFields resolves the field list for one event_type+schema_version
// within a project — a thin single-type read for callers (e.g. a query
// builder validating a field name) that don't need the full catalog.
// Looks up the most recent ingested event of that type to find which
// published version defined it, matching ListEventTypeCatalog's resolution
// path exactly.
func (uc *UseCase) DiscoverFields(ctx context.Context, projectID, eventType string, schemaVersion int) ([]domain.EventField, error) {
	summaries, err := uc.events.ListEventTypeSummaries(ctx, projectID)
	if err != nil {
		return nil, err
	}
	for _, s := range summaries {
		if s.EventType == eventType && s.SchemaVersion == schemaVersion {
			return uc.discoverFieldsForVersion(ctx, s.WorkflowVersionID, eventType, schemaVersion)
		}
	}
	return nil, ErrContractMissing
}

func (uc *UseCase) discoverFieldsForVersion(ctx context.Context, workflowVersionID, eventType string, schemaVersion int) ([]domain.EventField, error) {
	version, err := uc.workflows.GetWorkflowVersionByID(ctx, workflowVersionID)
	if err != nil {
		return nil, err
	}
	if version == nil {
		return nil, ErrContractMissing
	}
	contract, err := eventContractByType(version.DefinitionJSON, eventType, schemaVersion)
	if err != nil {
		return nil, err
	}
	return eventFieldsFromSchema(contract.OutputSchema), nil
}

// CatalogEntry is one schema-catalog row: an EventTypeSummary plus its
// resolved, discoverable fields.
type CatalogEntry struct {
	domain.EventTypeSummary
	Fields []domain.EventField `json:"fields"`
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
