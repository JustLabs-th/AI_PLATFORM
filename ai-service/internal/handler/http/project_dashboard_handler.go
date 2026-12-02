package http

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/middleware"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
)

const maxDashboardDefinitionBytes = 256 << 10

type ProjectDashboardHandler struct {
	repo     repository.DashboardRepository
	events   repository.EventRepository
	projects *projectuc.UseCase
}

func NewProjectDashboardHandler(api huma.API, repo repository.DashboardRepository, events repository.EventRepository, projects *projectuc.UseCase) {
	h := &ProjectDashboardHandler{repo: repo, events: events, projects: projects}
	operation := func(id, method, path, summary string) huma.Operation {
		return huma.Operation{OperationID: id, Method: method, Path: path, Summary: summary, Tags: []string{"Project Dashboards"}, Middlewares: huma.Middlewares{requireAuth}}
	}
	huma.Register(api, operation("list-project-dashboards", "GET", "/v1/projects/{project_key}/dashboards", "List project dashboards"), h.list)
	huma.Register(api, operation("create-project-dashboard", "POST", "/v1/projects/{project_key}/dashboards", "Create project dashboard"), h.create)
	huma.Register(api, operation("get-project-dashboard", "GET", "/v1/projects/{project_key}/dashboards/{dashboard_id}", "Get project dashboard"), h.get)
	huma.Register(api, operation("update-project-dashboard", "PUT", "/v1/projects/{project_key}/dashboards/{dashboard_id}", "Update project dashboard"), h.update)
	huma.Register(api, operation("delete-project-dashboard", "DELETE", "/v1/projects/{project_key}/dashboards/{dashboard_id}", "Delete project dashboard"), h.delete)
	huma.Register(api, operation("query-project-event-analytics", "POST", "/v1/projects/{project_key}/events/analytics", "Query safe Event analytics"), h.analytics)
}

type dashboardProjectInput struct {
	ProjectKey string `path:"project_key"`
}
type dashboardItemInput struct {
	ProjectKey  string `path:"project_key"`
	DashboardID string `path:"dashboard_id"`
}
type dashboardBody struct {
	Name        string          `json:"name" minLength:"1" maxLength:"120"`
	Description string          `json:"description,omitempty" maxLength:"500"`
	Definition  json.RawMessage `json:"definition"`
}
type dashboardCreateInput struct {
	ProjectKey string `path:"project_key"`
	Body       dashboardBody
}
type dashboardUpdateInput struct {
	ProjectKey  string `path:"project_key"`
	DashboardID string `path:"dashboard_id"`
	Body        dashboardBody
}
type dashboardOutput struct {
	Body struct {
		Data domain.ProjectDashboard `json:"data"`
	}
}
type dashboardListOutput struct {
	Body struct {
		Data []domain.ProjectDashboard `json:"data"`
	}
}

func dashboardCaller(ctx context.Context) (projectuc.Caller, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return projectuc.Caller{}, huma.Error401Unauthorized("unauthorized")
	}
	return projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}, nil
}
func (h *ProjectDashboardHandler) project(ctx context.Context, key string, write bool) (*domain.Project, projectuc.Caller, error) {
	caller, err := dashboardCaller(ctx)
	if err != nil {
		return nil, caller, err
	}
	p, err := h.projects.GetByKey(ctx, key, caller)
	if err != nil {
		return nil, caller, projectErr(err)
	}
	if write {
		if err := h.projects.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
			return nil, caller, huma.Error403Forbidden("access denied")
		}
	}
	return p, caller, nil
}
func validateDashboardDefinition(raw json.RawMessage) error {
	if len(raw) == 0 || len(raw) > maxDashboardDefinitionBytes || !json.Valid(raw) {
		return errors.New("definition must be valid JSON up to 256 KiB")
	}
	var def struct {
		SchemaVersion int                          `json:"schema_version"`
		Widgets       []json.RawMessage            `json:"widgets"`
		EdgeDisplay   *domain.DashboardEdgeDisplay `json:"edge_display"`
	}
	if json.Unmarshal(raw, &def) != nil || def.SchemaVersion != 1 {
		return errors.New("unsupported dashboard schema version")
	}
	if len(def.Widgets) > 50 {
		return errors.New("a dashboard supports at most 50 widgets")
	}
	if problem := validateLiveWidgets(def.Widgets); problem != "" {
		return errors.New(problem)
	}
	if def.EdgeDisplay != nil {
		if len(def.EdgeDisplay.EdgeIDs) > 50 {
			return errors.New("edge_display supports at most 50 Edges")
		}
		for _, id := range def.EdgeDisplay.EdgeIDs {
			if strings.TrimSpace(id) == "" || len(id) > 64 {
				return errors.New("edge_display.edge_ids must be Edge IDs")
			}
		}
	}
	return nil
}
func (h *ProjectDashboardHandler) list(ctx context.Context, input *dashboardProjectInput) (*dashboardListOutput, error) {
	p, _, err := h.project(ctx, input.ProjectKey, false)
	if err != nil {
		return nil, err
	}
	items, err := h.repo.ListDashboards(ctx, p.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list dashboards")
	}
	if items == nil {
		items = []domain.ProjectDashboard{}
	}
	out := &dashboardListOutput{}
	out.Body.Data = items
	return out, nil
}
func (h *ProjectDashboardHandler) create(ctx context.Context, input *dashboardCreateInput) (*dashboardOutput, error) {
	p, caller, err := h.project(ctx, input.ProjectKey, true)
	if err != nil {
		return nil, err
	}
	input.Body.Name = strings.TrimSpace(input.Body.Name)
	if err := validateDashboardDefinition(input.Body.Definition); err != nil {
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	d := &domain.ProjectDashboard{ProjectID: p.ID, Name: input.Body.Name, Description: strings.TrimSpace(input.Body.Description), Definition: input.Body.Definition, CreatedBy: caller.UserID, UpdatedBy: caller.UserID}
	if err := h.repo.CreateDashboard(ctx, d); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return nil, huma.Error409Conflict("dashboard name already exists")
		}
		return nil, huma.Error500InternalServerError("failed to create dashboard")
	}
	out := &dashboardOutput{}
	out.Body.Data = *d
	return out, nil
}
func (h *ProjectDashboardHandler) get(ctx context.Context, input *dashboardItemInput) (*dashboardOutput, error) {
	p, _, err := h.project(ctx, input.ProjectKey, false)
	if err != nil {
		return nil, err
	}
	d, err := h.repo.GetDashboard(ctx, p.ID, input.DashboardID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to load dashboard")
	}
	if d == nil {
		return nil, huma.Error404NotFound("dashboard not found")
	}
	out := &dashboardOutput{}
	out.Body.Data = *d
	return out, nil
}
func (h *ProjectDashboardHandler) update(ctx context.Context, input *dashboardUpdateInput) (*dashboardOutput, error) {
	p, caller, err := h.project(ctx, input.ProjectKey, true)
	if err != nil {
		return nil, err
	}
	if err := validateDashboardDefinition(input.Body.Definition); err != nil {
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	d, err := h.repo.GetDashboard(ctx, p.ID, input.DashboardID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to load dashboard")
	}
	if d == nil {
		return nil, huma.Error404NotFound("dashboard not found")
	}
	d.Name = strings.TrimSpace(input.Body.Name)
	d.Description = strings.TrimSpace(input.Body.Description)
	d.Definition = input.Body.Definition
	d.UpdatedBy = caller.UserID
	if err := h.repo.UpdateDashboard(ctx, d); err != nil {
		return nil, huma.Error500InternalServerError("failed to update dashboard")
	}
	out := &dashboardOutput{}
	out.Body.Data = *d
	return out, nil
}
func (h *ProjectDashboardHandler) delete(ctx context.Context, input *dashboardItemInput) (*struct{}, error) {
	p, _, err := h.project(ctx, input.ProjectKey, true)
	if err != nil {
		return nil, err
	}
	d, err := h.repo.GetDashboard(ctx, p.ID, input.DashboardID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to load dashboard")
	}
	if d == nil {
		return nil, huma.Error404NotFound("dashboard not found")
	}
	if err := h.repo.DeleteDashboard(ctx, p.ID, input.DashboardID); err != nil {
		return nil, huma.Error500InternalServerError("failed to delete dashboard")
	}
	return nil, nil
}

type analyticsInput struct {
	ProjectKey string `path:"project_key"`
	Body       domain.EventAnalyticsQuery
}
type analyticsData struct {
	Points []domain.EventAnalyticsPoint `json:"points"`
	Start  time.Time                    `json:"start"`
	End    time.Time                    `json:"end"`
}
type analyticsOutput struct {
	Body struct {
		Data analyticsData `json:"data"`
	}
}

func (h *ProjectDashboardHandler) analytics(ctx context.Context, input *analyticsInput) (*analyticsOutput, error) {
	p, _, err := h.project(ctx, input.ProjectKey, false)
	if err != nil {
		return nil, err
	}
	q := input.Body
	now := time.Now().UTC()
	if q.End.IsZero() {
		q.End = now
	}
	if q.Start.IsZero() {
		q.Start = q.End.Add(-24 * time.Hour)
	}
	if !q.Start.Before(q.End) || q.End.Sub(q.Start) > 366*24*time.Hour {
		return nil, huma.Error422UnprocessableEntity("time range must be positive and no longer than 366 days")
	}
	if q.Measure == "" {
		q.Measure = "count"
	}
	points, err := h.events.QueryEventAnalytics(ctx, p.ID, q)
	if err != nil {
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	if points == nil {
		points = []domain.EventAnalyticsPoint{}
	}
	out := &analyticsOutput{}
	out.Body.Data = analyticsData{Points: points, Start: q.Start, End: q.End}
	return out, nil
}
