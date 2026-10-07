package http

import (
	"encoding/json"
	"net/http"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
	edgeuc "ai-service/internal/usecase/edge"

	"github.com/go-chi/chi/v5"
)

// EdgeDashboardHandler serves the dashboards an Edge renders locally (the
// Edge display). Edge-authenticated: an Edge only ever sees dashboards of the
// project it is assigned to, and only those marked for it.
type EdgeDashboardHandler struct {
	dashboards repository.DashboardRepository
	edgeUC     *edgeuc.UseCase
}

func NewEdgeDashboardHandler(router chi.Router, dashboards repository.DashboardRepository, edgeUC *edgeuc.UseCase) {
	h := &EdgeDashboardHandler{dashboards: dashboards, edgeUC: edgeUC}
	router.Get("/v1/edge/dashboards", h.list)
}

type edgeDashboard struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Definition json.RawMessage `json:"definition"`
	UpdatedAt  string          `json:"updated_at"`
}

func (h *EdgeDashboardHandler) list(w http.ResponseWriter, r *http.Request) {
	token := extractBearerToken(r)
	if token == "" {
		jsonError(w, "missing authorization", http.StatusUnauthorized)
		return
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil || edge == nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	out := []edgeDashboard{}
	projectID := edge.AssignedProjectID()
	if projectID == "" {
		jsonOK(w, map[string]any{"data": out})
		return
	}
	items, err := h.dashboards.ListDashboards(r.Context(), projectID)
	if err != nil {
		jsonError(w, "failed to list dashboards", http.StatusInternalServerError)
		return
	}
	for _, d := range items {
		if !domain.ShownOnEdge(d.Definition, edge.ID) {
			continue
		}
		out = append(out, edgeDashboard{ID: d.ID, Name: d.Name, Definition: d.Definition,
			UpdatedAt: d.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z07:00")})
	}
	jsonOK(w, map[string]any{"data": out})
}
