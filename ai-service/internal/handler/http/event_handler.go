package http

import (
	"ai-service/internal/domain"
	edgeuc "ai-service/internal/usecase/edge"
	eventuc "ai-service/internal/usecase/event"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/middleware"
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

const maxEventEnvelopeBytes = 1 << 20

type EventHandler struct {
	events   *eventuc.UseCase
	projects *projectuc.UseCase
	edges    *edgeuc.UseCase
}

type EventListInput struct {
	ProjectKey string `path:"project_key"`
	EventType  string `query:"event_type"`
	Limit      int    `query:"limit" minimum:"1" maximum:"200" default:"50"`
	Offset     int    `query:"offset" minimum:"0" default:"0"`
}

type EventListOutput struct {
	Body struct {
		Data   []domain.WorkflowEvent `json:"data"`
		Total  int                    `json:"total"`
		Limit  int                    `json:"limit"`
		Offset int                    `json:"offset"`
	}
}

func NewEventHandler(api huma.API, router chi.Router, events *eventuc.UseCase, projects *projectuc.UseCase, edges *edgeuc.UseCase) {
	h := &EventHandler{events: events, projects: projects, edges: edges}
	router.Post("/v1/edge/events", h.ingest)
	huma.Register(api, huma.Operation{
		OperationID: "list-project-events",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/events",
		Summary:     "List retained Workflow Events",
		Tags:        []string{"Events"},
		Description: "Lists Event metadata visible to the project caller. Payload is present only when the published Event Output contract uses full_payload.",
		Middlewares: huma.Middlewares{requireAuth},
	}, h.list)
	huma.Register(api, huma.Operation{
		OperationID: "list-event-catalog",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/events/catalog",
		Summary:     "List the project's Event schema catalog",
		Tags:        []string{"Events"},
		Description: "Every distinct (event_type, schema_version) actually ingested for the project, with discoverable fields resolved from the owning published Workflow version.",
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listCatalog)
	huma.Register(api, huma.Operation{
		OperationID: "discover-event-fields",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/events/catalog/{event_type}/fields",
		Summary:     "Discover the fields of one Event type",
		Tags:        []string{"Events"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.discoverFields)
}

func (h *EventHandler) ingest(w http.ResponseWriter, r *http.Request) {
	token := extractBearerToken(r)
	if token == "" {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	edge, err := h.edges.ValidateToken(r.Context(), token)
	if err != nil || edge == nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxEventEnvelopeBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var envelope domain.EventEnvelopeV1
	if err := decoder.Decode(&envelope); err != nil {
		jsonError(w, "invalid event envelope", http.StatusBadRequest)
		return
	}
	if _, err := uuid.Parse(envelope.EventID); err != nil {
		jsonError(w, "event_id must be a UUID", http.StatusBadRequest)
		return
	}

	result, err := h.events.Ingest(r.Context(), edge, envelope)
	if err != nil {
		switch {
		case errors.Is(err, eventuc.ErrUnauthorized):
			jsonError(w, "event does not belong to authenticated edge", http.StatusForbidden)
		case errors.Is(err, eventuc.ErrConflict):
			jsonError(w, "event_id conflicts with an existing event", http.StatusConflict)
		case errors.Is(err, eventuc.ErrInvalid), errors.Is(err, eventuc.ErrContractMissing):
			jsonError(w, err.Error(), http.StatusUnprocessableEntity)
		default:
			jsonError(w, "failed to ingest event", http.StatusInternalServerError)
		}
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	_ = json.NewEncoder(w).Encode(map[string]any{"data": result})
}

func (h *EventHandler) list(ctx context.Context, input *EventListInput) (*EventListOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	project, err := h.projects.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	events, total, err := h.events.List(ctx, project.ID, input.EventType, input.Limit, input.Offset)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list events")
	}
	limit := input.Limit
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	offset := input.Offset
	if offset < 0 {
		offset = 0
	}
	out := &EventListOutput{}
	out.Body.Data = events
	out.Body.Total = total
	out.Body.Limit = limit
	out.Body.Offset = offset
	return out, nil
}

type EventCatalogListInput struct {
	ProjectKey string `path:"project_key"`
}

type EventCatalogListOutput struct {
	Body struct {
		Data []eventuc.CatalogEntry `json:"data"`
	}
}

func (h *EventHandler) listCatalog(ctx context.Context, input *EventCatalogListInput) (*EventCatalogListOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	project, err := h.projects.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	entries, err := h.events.ListEventTypeCatalog(ctx, project.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list event catalog")
	}
	out := &EventCatalogListOutput{}
	out.Body.Data = entries
	return out, nil
}

type DiscoverEventFieldsInput struct {
	ProjectKey    string `path:"project_key"`
	EventType     string `path:"event_type"`
	SchemaVersion int    `query:"schema_version" default:"1"`
}

// eventFieldsDTO is explicitly named — an anonymous inline struct here
// gets a synthesized schema name ("DataStruct") that can collide with an
// unrelated handler's own anonymous Body.Data struct and panic at server
// startup (`panic: duplicate name: DataStruct`) — a known huma v2.36.0 bug
// class hit multiple times already this session.
type eventFieldsDTO struct {
	Fields []domain.EventField `json:"fields"`
}

type DiscoverEventFieldsOutput struct {
	Body struct {
		Data eventFieldsDTO `json:"data"`
	}
}

func (h *EventHandler) discoverFields(ctx context.Context, input *DiscoverEventFieldsInput) (*DiscoverEventFieldsOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	project, err := h.projects.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	fields, err := h.events.DiscoverFields(ctx, project.ID, input.EventType, input.SchemaVersion)
	if err != nil {
		if errors.Is(err, eventuc.ErrContractMissing) {
			return nil, huma.Error404NotFound("event type not found")
		}
		return nil, huma.Error500InternalServerError("failed to discover fields")
	}
	out := &DiscoverEventFieldsOutput{}
	out.Body.Data.Fields = fields
	return out, nil
}
