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
