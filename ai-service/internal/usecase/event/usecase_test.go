package event

import (
	"ai-service/internal/domain"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"
)

type fakeEventRepo struct {
	evidence []domain.EventEvidence // evidence rows of already-expired Events
	events   map[string]*domain.WorkflowEvent
	expiry   *time.Time
	expiries map[string]time.Time // per-event expires_at, only set when non-nil
	clock    func() time.Time     // defaults to time.Now; overridable for purge tests
}

func (r *fakeEventRepo) QueryEventAnalytics(context.Context, string, domain.EventAnalyticsQuery) ([]domain.EventAnalyticsPoint, error) {
	return nil, nil
}

func (r *fakeEventRepo) ListExpiredEvidence(_ context.Context, limit int) ([]domain.EventEvidence, error) {
	if len(r.evidence) > limit {
		return append([]domain.EventEvidence(nil), r.evidence[:limit]...), nil
	}
	return append([]domain.EventEvidence(nil), r.evidence...), nil
}

func (r *fakeEventRepo) DeleteEventEvidence(_ context.Context, ids []string) error {
	drop := map[string]bool{}
	for _, id := range ids {
		drop[id] = true
	}
	kept := r.evidence[:0:0]
	for _, item := range r.evidence {
		if !drop[item.ID] {
			kept = append(kept, item)
		}
	}
	r.evidence = kept
	return nil
}

func (r *fakeEventRepo) UpsertEventEvidence(ctx context.Context, evidence *domain.EventEvidence) error {
	return nil
}
func (r *fakeEventRepo) ListEventEvidence(ctx context.Context, eventID string) ([]domain.EventEvidence, error) {
	return nil, nil
}

func (r *fakeEventRepo) InsertEvent(_ context.Context, event *domain.WorkflowEvent, expiry *time.Time) (bool, error) {
	if _, exists := r.events[event.EventID]; exists {
		return false, nil
	}
	copy := *event
	copy.Payload = append(domain.NullableJSON(nil), event.Payload...)
	r.events[event.EventID] = &copy
	r.expiry = expiry
	if expiry != nil {
		if r.expiries == nil {
			r.expiries = map[string]time.Time{}
		}
		r.expiries[event.EventID] = *expiry
	}
	return true, nil
}

func (r *fakeEventRepo) PurgeExpiredEvents(context.Context) (int64, error) {
	now := time.Now
	if r.clock != nil {
		now = r.clock
	}
	var deleted int64
	for id, expiresAt := range r.expiries {
		if !expiresAt.After(now()) {
			delete(r.events, id)
			delete(r.expiries, id)
			deleted++
		}
	}
	return deleted, nil
}

func (r *fakeEventRepo) GetEvent(_ context.Context, id string) (*domain.WorkflowEvent, error) {
	return r.events[id], nil
}

func (r *fakeEventRepo) ListEvents(context.Context, string, string, string, string, int, int) ([]domain.WorkflowEvent, int, error) {
	return nil, 0, nil
}

func (r *fakeEventRepo) ListEventTypeSummaries(_ context.Context, projectID string) ([]domain.EventTypeSummary, error) {
	type key struct {
		eventType, versionID string
		schemaVersion        int
	}
	grouped := map[key]*domain.EventTypeSummary{}
	for _, e := range r.events {
		if e.ProjectID != projectID {
			continue
		}
		k := key{e.EventType, e.WorkflowVersionID, e.SchemaVersion}
		s, ok := grouped[k]
		if !ok {
			s = &domain.EventTypeSummary{
				EventType: e.EventType, SchemaVersion: e.SchemaVersion, WorkflowVersionID: e.WorkflowVersionID,
				FirstSeen: e.OccurredAt, LastSeen: e.OccurredAt,
			}
			grouped[k] = s
		}
		s.Count++
		if e.OccurredAt.Before(s.FirstSeen) {
			s.FirstSeen = e.OccurredAt
		}
		if e.OccurredAt.After(s.LastSeen) {
			s.LastSeen = e.OccurredAt
		}
	}
	out := make([]domain.EventTypeSummary, 0, len(grouped))
	for _, s := range grouped {
		out = append(out, *s)
	}
	return out, nil
}

type fakeWorkflowReader struct {
	deployment *domain.WorkflowDeployment
	version    *domain.WorkflowVersion
	versions   map[string]*domain.WorkflowVersion // optional: looked up by ID first, falls back to `version`
}

func (r fakeWorkflowReader) GetDeployment(context.Context, string) (*domain.WorkflowDeployment, error) {
	return r.deployment, nil
}

func (r fakeWorkflowReader) GetWorkflowVersionByID(_ context.Context, id string) (*domain.WorkflowVersion, error) {
	if r.versions != nil {
		if v, ok := r.versions[id]; ok {
			return v, nil
		}
	}
	return r.version, nil
}

func TestIngestAppliesPublishedPersistenceAndIsIdempotent(t *testing.T) {
	for _, mode := range []string{domain.EventPersistenceNone, domain.EventPersistenceFullPayload} {
		t.Run(mode, func(t *testing.T) {
			now := time.Date(2026, 7, 28, 10, 0, 0, 0, time.UTC)
			repo := &fakeEventRepo{events: map[string]*domain.WorkflowEvent{}}
			reader := fakeWorkflowReader{
				deployment: &domain.WorkflowDeployment{
					ID: "deployment-1", ProjectID: "project-1", WorkflowVersionID: "version-1", EdgeID: "edge-1",
				},
				version: &domain.WorkflowVersion{ID: "version-1", DefinitionJSON: eventDefinition(mode)},
			}
			uc := New(repo, reader)
			uc.now = func() time.Time { return now }
			envelope := validEnvelope(now)

			result, err := uc.Ingest(context.Background(), &domain.Edge{ID: "edge-1", ProjectID: edgeProjectID("project-1")}, envelope)
			if err != nil {
				t.Fatal(err)
			}
			if result.Duplicate {
				t.Fatal("first delivery must not be duplicate")
			}
			stored := repo.events[envelope.EventID]
			if mode == domain.EventPersistenceNone && len(stored.Payload) != 0 {
				t.Fatal("none mode retained payload")
			}
			if mode == domain.EventPersistenceFullPayload && len(stored.Payload) == 0 {
				t.Fatal("full_payload mode discarded payload")
			}

			result, err = uc.Ingest(context.Background(), &domain.Edge{ID: "edge-1", ProjectID: edgeProjectID("project-1")}, envelope)
			if err != nil || !result.Duplicate {
				t.Fatalf("second delivery must be accepted as duplicate: result=%#v err=%v", result, err)
			}
		})
	}
}

func TestIngestRejectsPayloadOutsidePublishedSchema(t *testing.T) {
	now := time.Date(2026, 7, 28, 10, 0, 0, 0, time.UTC)
	repo := &fakeEventRepo{events: map[string]*domain.WorkflowEvent{}}
	uc := New(repo, fakeWorkflowReader{
		deployment: &domain.WorkflowDeployment{
			ID: "deployment-1", ProjectID: "project-1", WorkflowVersionID: "version-1", EdgeID: "edge-1",
		},
		version: &domain.WorkflowVersion{ID: "version-1", DefinitionJSON: eventDefinition(domain.EventPersistenceFullPayload)},
	})
	uc.now = func() time.Time { return now }
	envelope := validEnvelope(now)
	envelope.Payload = json.RawMessage(`{"confidence":"high"}`)

	if _, err := uc.Ingest(context.Background(), &domain.Edge{ID: "edge-1", ProjectID: edgeProjectID("project-1")}, envelope); err == nil {
		t.Fatal("expected payload type validation error")
	}
}

func eventDefinition(mode string) json.RawMessage {
	retention := `,"retention_days":30`
	if mode == domain.EventPersistenceNone {
		retention = ""
	}
	return json.RawMessage(`{
		"schema_version":1,
		"nodes":[{
			"id":"event-node","type":"event",
			"data":{"tool_key":"event-1","config":{
				"event_type":"safety.person_detected",
				"schema_version":1,
				"persistence_mode":"` + mode + `"` + retention + `,
				"output_schema":{"type":"object","required":["confidence"],"properties":{"confidence":{"type":"number"}}}
			}}
		}]
	}`)
}

func validEnvelope(now time.Time) domain.EventEnvelopeV1 {
	return domain.EventEnvelopeV1{
		EnvelopeVersion:   1,
		EventID:           "10000000-0000-4000-8000-000000000001",
		EventType:         "safety.person_detected",
		OccurredAt:        now,
		ProjectID:         "project-1",
		WorkflowVersionID: "version-1",
		DeploymentID:      "deployment-1",
		EdgeID:            "edge-1",
		SchemaVersion:     1,
		Source:            domain.EventSource{NodeID: "event-node", ToolKey: "event-1"},
		Payload:           json.RawMessage(`{"confidence":0.91}`),
	}
}

func TestEventContractByType_FindsByEventTypeAndSchemaVersion(t *testing.T) {
	def := eventDefinition(domain.EventPersistenceFullPayload)
	contract, err := eventContractByType(def, "safety.person_detected", 1)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if contract.NodeID != "event-node" {
		t.Fatalf("expected node-id event-node, got %q", contract.NodeID)
	}
}

func TestEventContractByType_MissingWhenTypeOrSchemaVersionDiffer(t *testing.T) {
	def := eventDefinition(domain.EventPersistenceFullPayload)
	if _, err := eventContractByType(def, "wrong.type", 1); err != ErrContractMissing {
		t.Fatalf("expected ErrContractMissing for a mismatched event_type, got %v", err)
	}
	if _, err := eventContractByType(def, "safety.person_detected", 2); err != ErrContractMissing {
		t.Fatalf("expected ErrContractMissing for a mismatched schema_version, got %v", err)
	}
}

// Regression: the real Workflow editor UI always sets a tool node's
// top-level "type" to the generic React Flow wrapper "tool" and puts the
// real type in data.toolType — never the other way around. Without
// eventGraphNode.nodeType() preferring data.toolType, findEventNode never
// matches a real UI-authored Event node's "event" type, and every Event
// emitted from such a Workflow fails ingestion with ErrContractMissing.
func TestEventContract_FindsRealUIAuthoredNodeShape(t *testing.T) {
	def := json.RawMessage(`{
		"schema_version":1,
		"nodes":[{
			"id":"n2","type":"tool",
			"data":{"toolType":"event","tool_key":"event-1","config":{
				"event_type":"safety.person_detected",
				"schema_version":1,
				"persistence_mode":"full_payload","retention_days":30,
				"output_schema":{"type":"object","required":["confidence"],"properties":{"confidence":{"type":"number"}}}
			}}
		}]
	}`)
	contract, err := eventContract(def, "event-1")
	if err != nil {
		t.Fatalf("expected the real UI's node shape (type:\"tool\" + data.toolType) to resolve, got: %v", err)
	}
	if contract.EventType != "safety.person_detected" {
		t.Fatalf("unexpected event type: %q", contract.EventType)
	}
}

func TestEventContract_StillFindsByToolKey(t *testing.T) {
	// Regression: generalizing eventContract into findEventNode must not
	// break the original tool_key-based lookup ingestion still relies on.
	def := eventDefinition(domain.EventPersistenceFullPayload)
	contract, err := eventContract(def, "event-1")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if contract.EventType != "safety.person_detected" {
		t.Fatalf("unexpected event type: %q", contract.EventType)
	}
}

func TestEventFieldsFromSchema_MarksRequiredAndTypes(t *testing.T) {
	schema := map[string]any{
		"required": []any{"confidence"},
		"properties": map[string]any{
			"confidence": map[string]any{"type": "number"},
			"label":      map[string]any{"type": "string"},
		},
	}
	fields := eventFieldsFromSchema(schema)
	if len(fields) != 2 {
		t.Fatalf("expected 2 fields, got %d: %+v", len(fields), fields)
	}
	byName := map[string]domain.EventField{}
	for _, f := range fields {
		byName[f.Name] = f
	}
	if !byName["confidence"].Required || byName["confidence"].Type != "number" {
		t.Fatalf("expected confidence to be required number, got %+v", byName["confidence"])
	}
	if byName["label"].Required || byName["label"].Type != "string" {
		t.Fatalf("expected label to be optional string, got %+v", byName["label"])
	}
}

func TestEventFieldsFromSchema_EmptySchemaReturnsEmptyNotNil(t *testing.T) {
	fields := eventFieldsFromSchema(map[string]any{})
	if fields == nil {
		t.Fatal("expected a non-nil empty slice for a schema with no properties")
	}
	if len(fields) != 0 {
		t.Fatalf("expected no fields, got %+v", fields)
	}
}

func TestListEventTypeCatalog_ResolvesFieldsPerVersion(t *testing.T) {
	repo := &fakeEventRepo{events: map[string]*domain.WorkflowEvent{
		"e1": {EventID: "e1", ProjectID: "project-1", EventType: "safety.person_detected", SchemaVersion: 1, WorkflowVersionID: "version-1", OccurredAt: time.Date(2026, 7, 28, 10, 0, 0, 0, time.UTC)},
		"e2": {EventID: "e2", ProjectID: "project-1", EventType: "safety.person_detected", SchemaVersion: 1, WorkflowVersionID: "version-1", OccurredAt: time.Date(2026, 7, 28, 11, 0, 0, 0, time.UTC)},
	}}
	reader := fakeWorkflowReader{versions: map[string]*domain.WorkflowVersion{
		"version-1": {ID: "version-1", DefinitionJSON: eventDefinition(domain.EventPersistenceFullPayload)},
	}}
	uc := New(repo, reader)

	entries, err := uc.ListEventTypeCatalog(context.Background(), "project-1")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(entries) != 1 {
		t.Fatalf("expected exactly 1 catalog entry, got %d: %+v", len(entries), entries)
	}
	entry := entries[0]
	if entry.EventType != "safety.person_detected" || entry.Count != 2 {
		t.Fatalf("unexpected summary: %+v", entry.EventTypeSummary)
	}
	if len(entry.Fields) != 1 || entry.Fields[0].Name != "confidence" {
		t.Fatalf("expected the confidence field resolved from version-1's schema, got %+v", entry.Fields)
	}
}

func TestPurgeExpired_RemovesOnlyPastRetentionWindow(t *testing.T) {
	now := time.Date(2026, 7, 29, 12, 0, 0, 0, time.UTC)
	repo := &fakeEventRepo{events: map[string]*domain.WorkflowEvent{}, clock: func() time.Time { return now }}
	reader := fakeWorkflowReader{
		deployment: &domain.WorkflowDeployment{ID: "deployment-1", ProjectID: "project-1", WorkflowVersionID: "version-1", EdgeID: "edge-1"},
		version:    &domain.WorkflowVersion{ID: "version-1", DefinitionJSON: eventDefinition(domain.EventPersistenceFullPayload)},
	}
	uc := New(repo, reader)

	// One event whose retention window already passed, one that's still current.
	uc.now = func() time.Time { return now.Add(-31 * 24 * time.Hour) } // occurred 31 days ago
	expired := validEnvelope(uc.now())
	expired.EventID = "10000000-0000-4000-8000-000000000002"
	if _, err := uc.Ingest(context.Background(), &domain.Edge{ID: "edge-1", ProjectID: edgeProjectID("project-1")}, expired); err != nil {
		t.Fatalf("unexpected error ingesting expired event: %v", err)
	}

	uc.now = func() time.Time { return now.Add(-1 * time.Hour) } // occurred 1 hour ago, well within 30d retention
	fresh := validEnvelope(uc.now())
	fresh.EventID = "10000000-0000-4000-8000-000000000003"
	if _, err := uc.Ingest(context.Background(), &domain.Edge{ID: "edge-1", ProjectID: edgeProjectID("project-1")}, fresh); err != nil {
		t.Fatalf("unexpected error ingesting fresh event: %v", err)
	}

	deleted, err := uc.PurgeExpired(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if deleted != 1 {
		t.Fatalf("expected exactly 1 expired event purged, got %d", deleted)
	}
	if _, ok := repo.events[expired.EventID]; ok {
		t.Fatal("expired event should have been purged")
	}
	if _, ok := repo.events[fresh.EventID]; !ok {
		t.Fatal("fresh event should not have been purged")
	}
}

func edgeProjectID(value string) *string { return &value }

func TestDiscoverFields_ReturnsErrContractMissingForUnknownType(t *testing.T) {
	repo := &fakeEventRepo{events: map[string]*domain.WorkflowEvent{}}
	reader := fakeWorkflowReader{}
	uc := New(repo, reader)

	if _, err := uc.DiscoverFields(context.Background(), "project-1", "never.seen", 1); err != ErrContractMissing {
		t.Fatalf("expected ErrContractMissing, got %v", err)
	}
}

type fakeObjectStore struct {
	deleted []string
	failOn  string
}

func (s *fakeObjectStore) Delete(_ context.Context, key string) error {
	if key == s.failOn {
		return errors.New("storage unavailable")
	}
	s.deleted = append(s.deleted, key)
	return nil
}

func TestPurgeExpired_DeletesEvidenceObjectsBeforeEvents(t *testing.T) {
	repo := &fakeEventRepo{events: map[string]*domain.WorkflowEvent{}}
	for i := 0; i < evidencePurgeBatch+5; i++ { // more than one batch
		repo.evidence = append(repo.evidence, domain.EventEvidence{ID: fmt.Sprintf("ev-%d", i), StorageKey: fmt.Sprintf("events/e/%d.jpg", i)})
	}
	store := &fakeObjectStore{}
	uc := New(repo, fakeWorkflowReader{})
	uc.SetEvidenceStorage(store)

	if _, err := uc.PurgeExpired(context.Background()); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(store.deleted) != evidencePurgeBatch+5 || len(repo.evidence) != 0 {
		t.Fatalf("expected every object and row removed, deleted=%d rows left=%d", len(store.deleted), len(repo.evidence))
	}
}

func TestPurgeExpired_StorageFailureKeepsRowsForRetry(t *testing.T) {
	repo := &fakeEventRepo{
		events:   map[string]*domain.WorkflowEvent{"e1": {EventID: "e1"}},
		expiries: map[string]time.Time{"e1": time.Now().Add(-time.Hour)},
		evidence: []domain.EventEvidence{{ID: "ev-1", StorageKey: "ok.jpg"}, {ID: "ev-2", StorageKey: "bad.jpg"}},
	}
	uc := New(repo, fakeWorkflowReader{})
	uc.SetEvidenceStorage(&fakeObjectStore{failOn: "bad.jpg"})

	if _, err := uc.PurgeExpired(context.Background()); err == nil {
		t.Fatal("expected the storage error to surface")
	}
	if _, ok := repo.events["e1"]; !ok {
		t.Fatal("Event must stay so the next sweep can retry its evidence")
	}
	if len(repo.evidence) != 2 {
		t.Fatalf("evidence rows must stay when the batch failed, got %d", len(repo.evidence))
	}
}
