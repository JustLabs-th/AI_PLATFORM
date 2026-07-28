package event

import (
	"ai-service/internal/domain"
	"context"
	"encoding/json"
	"testing"
	"time"
)

type fakeEventRepo struct {
	events map[string]*domain.WorkflowEvent
	expiry *time.Time
}

func (r *fakeEventRepo) InsertEvent(_ context.Context, event *domain.WorkflowEvent, expiry *time.Time) (bool, error) {
	if _, exists := r.events[event.EventID]; exists {
		return false, nil
	}
	copy := *event
	copy.Payload = append(json.RawMessage(nil), event.Payload...)
	r.events[event.EventID] = &copy
	r.expiry = expiry
	return true, nil
}

func (r *fakeEventRepo) GetEvent(_ context.Context, id string) (*domain.WorkflowEvent, error) {
	return r.events[id], nil
}

func (r *fakeEventRepo) ListEvents(context.Context, string, string, int, int) ([]domain.WorkflowEvent, int, error) {
	return nil, 0, nil
}

type fakeWorkflowReader struct {
	deployment *domain.WorkflowDeployment
	version    *domain.WorkflowVersion
}

func (r fakeWorkflowReader) GetDeployment(context.Context, string) (*domain.WorkflowDeployment, error) {
	return r.deployment, nil
}

func (r fakeWorkflowReader) GetWorkflowVersionByID(context.Context, string) (*domain.WorkflowVersion, error) {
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

			result, err := uc.Ingest(context.Background(), &domain.Edge{ID: "edge-1", ProjectID: "project-1"}, envelope)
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

			result, err = uc.Ingest(context.Background(), &domain.Edge{ID: "edge-1", ProjectID: "project-1"}, envelope)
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

	if _, err := uc.Ingest(context.Background(), &domain.Edge{ID: "edge-1", ProjectID: "project-1"}, envelope); err == nil {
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
