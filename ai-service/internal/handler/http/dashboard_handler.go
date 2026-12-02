package http

import (
	"ai-service/internal/domain"
	edgeuc "ai-service/internal/usecase/edge"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/middleware"
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
)

// ── DTOs ────────────────────────────────────────────────────────────────────

type ProjectListInput struct {
	Status       string `query:"status"`
	DepartmentID string `query:"department_id"`
	Limit        int    `query:"limit"`
	Offset       int    `query:"offset"`
}

type ProjectListOutput struct {
	Body struct {
		Data  []domain.Project `json:"data"`
		Total int              `json:"total"`
	}
}

type CreateProjectInput struct {
	Body struct {
		ProjectKey   string  `json:"project_key"`
		Name         string  `json:"name"`
		Description  string  `json:"description"`
		TaskType     string  `json:"task_type" enum:"object_detection,classification,segmentation,pose,obb" default:"object_detection"`
		DepartmentID *string `json:"department_id,omitempty"`
	}
}

type ProjectOutput struct {
	Body struct {
		Data *domain.Project `json:"data"`
	}
}

type ProjectByKeyInput struct {
	ProjectKey string `path:"project_key"`
}

type ProjectMembersOutput struct {
	Body struct {
		Data []domain.ProjectMember `json:"data"`
	}
}

type AddProjectMemberInput struct {
	ProjectKey string `path:"project_key"`
	Body       struct {
		EmployeeID string `json:"employee_id" minLength:"1"`
		Role       string `json:"role" enum:"owner,member" default:"member"`
	}
}

type ProjectMemberInput struct {
	ProjectKey string `path:"project_key"`
	UserID     string `path:"user_id"`
}

type UpdateProjectMemberInput struct {
	ProjectKey string `path:"project_key"`
	UserID     string `path:"user_id"`
	Body       struct {
		Role string `json:"role" enum:"owner,member"`
	}
}

type EdgeListInput struct {
	ProjectID string `query:"project_id"`
	Limit     int    `query:"limit"`
}

type EdgeListOutput struct {
	Body struct {
		Data []domain.Edge `json:"data"`
	}
}

type AdminEdgeListOutput struct {
	Body struct {
		Data []AdminEdgeDTO `json:"data"`
	}
}

type AdminEdgeDTO struct {
	domain.Edge
	Cameras     []EdgeCameraDTO `json:"cameras"`
	ProjectName string          `json:"project_name"`
	ProjectKey  string          `json:"project_key"`
}

type UpdateProjectInput struct {
	ProjectKey string `path:"project_key"`
	Body       struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		TaskType    string `json:"task_type,omitempty" enum:"object_detection,classification,segmentation,pose,obb"`
	}
}

type ProjectEdgeListInput struct {
	ProjectKey string `path:"project_key"`
}

type ProjectEdgeListOutput struct {
	Body struct {
		Data []domain.Edge `json:"data"`
	}
}

type RegisterEdgeInput struct {
	ProjectKey string `path:"project_key"`
	Body       struct {
		EdgeKey      string `json:"edge_key"`
		Name         string `json:"name"`
		DeviceType   string `json:"device_type"`
		EdgeModel    string `json:"edge_model"`
		SerialNumber string `json:"serial_number"`
	}
}

type AdminRegisterEdgeInput struct {
	Body struct {
		EdgeKey      string `json:"edge_key"`
		Name         string `json:"name"`
		EdgeModel    string `json:"edge_model"`
		SerialNumber string `json:"serial_number"`
		DeviceType   string `json:"device_type"`
		ProjectKey   string `json:"project_key,omitempty"`
	}
}

type AdminEdgeKeyInput struct {
	EdgeKey string `path:"edge_key"`
}

type AdminEdgeAssignmentInput struct {
	EdgeKey string `path:"edge_key"`
	Body    struct {
		ProjectKey string `json:"project_key"`
	}
}

type AdminEdgeAccessInput struct {
	EdgeKey string `path:"edge_key"`
	Body    struct {
		AccessStatus string `json:"access_status" enum:"active,disabled"`
	}
}

type AdminEdgeRenameInput struct {
	EdgeKey string `path:"edge_key"`
	Body    struct {
		Name string `json:"name" maxLength:"400"`
	}
}

type RegisterEdgeOutput struct {
	Body struct {
		Data  *domain.Edge `json:"data"`
		Token string       `json:"token"`
	}
}

// EdgeCameraDTO is the redacted, browser-facing shape of a Camera — it
// deliberately omits RtspURL (and anything else credential-bearing), unlike
// domain.Camera which carries the raw RTSP URL for server-side use.
type EdgeCameraDTO struct {
	ID        string  `json:"id"`
	EdgeID    string  `json:"edge_id"`
	CameraKey string  `json:"camera_key"`
	Name      string  `json:"name"`
	Enabled   bool    `json:"enabled"`
	Status    *string `json:"status,omitempty"`
}

// EdgeWithCamerasDTO is a named type (not an inline anonymous struct) so
// huma's OpenAPI schema registry doesn't synthesize a name for it — an
// earlier anonymous "Body.Data struct{...}" elsewhere in this package
// already collided with another handler's synthesized "DataStruct" name and
// crashed the service at startup; naming every such type explicitly avoids
// a repeat.
type EdgeWithCamerasDTO struct {
	domain.Edge
	Cameras []EdgeCameraDTO `json:"cameras"`
}

type EdgeWithCamerasOutput struct {
	Body struct {
		Data EdgeWithCamerasDTO `json:"data"`
	}
}

type EdgeKeyInput struct {
	ProjectKey string `path:"project_key"`
	EdgeKey    string `path:"edge_key"`
}

type RotateTokenOutput struct {
	Body struct {
		Data  *domain.Edge `json:"data"`
		Token string       `json:"token"`
	}
}

type DashboardSummaryOutput struct {
	Body struct {
		Data DashboardSummary `json:"data"`
	}
}

type DashboardSummary struct {
	ProjectsTotal int `json:"projects_total"`
	EdgesOnline   int `json:"edges_online"`
	EdgesOffline  int `json:"edges_offline"`
	EdgesTotal    int `json:"edges_total"`
}

// ── Handler ─────────────────────────────────────────────────────────────────

type DashboardHandler struct {
	projectUC *projectuc.UseCase
	edgeUC    *edgeuc.UseCase
}

func NewDashboardHandler(api huma.API, projectUC *projectuc.UseCase, edgeUC *edgeuc.UseCase) {
	h := &DashboardHandler{projectUC: projectUC, edgeUC: edgeUC}

	huma.Register(api, huma.Operation{
		OperationID: "list-projects",
		Method:      http.MethodGet,
		Path:        "/v1/projects",
		Summary:     "List projects",
		Tags:        []string{"Projects"},
		Description: `Lists projects visible to the caller. Regular users only see projects where their department matches the project's department, or where they're an explicit member; admins (` + "`srt-ai:admin`" + ` permission) see every project regardless of department.

Supports ` + "`?status=`" + ` to filter by lifecycle state (` + "`pending`" + `/` + "`active`" + `/` + "`rejected`" + ` — new projects start ` + "`pending`" + ` until an admin calls accept-project) and standard ` + "`?limit=&offset=`" + ` pagination (default limit 20). Response includes a ` + "`total`" + ` count alongside the page of results, for building pagination UI.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listProjects)

	huma.Register(api, huma.Operation{
		OperationID: "create-project",
		Method:      http.MethodPost,
		Path:        "/v1/projects",
		Summary:     "Create a new project",
		Tags:        []string{"Projects"},
		Description: `Creates a new project owned by the caller's department, starting in ` + "`pending`" + ` status — it won't appear in most listings or be usable until an admin approves it via accept-project (or rejects it via reject-project).

` + "`project_key`" + ` must be unique across the whole system (used in every ` + "`/v1/projects/{project_key}/...`" + ` URL going forward, so choose something stable and URL-safe) — returns **409 Conflict** if it's already taken. The caller is automatically recorded as the project's creator.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createProject)

	huma.Register(api, huma.Operation{
		OperationID: "get-project-by-key",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}",
		Summary:     "Get project by key",
		Tags:        []string{"Projects"},
		Description: `Fetches a single project's details by its ` + "`project_key`" + `. This is the lookup nearly every other per-project endpoint does internally first (to resolve the key in the URL to an internal ID and check access) — calling it directly is mainly useful for a project's own overview/settings page.

Returns **404** if the key doesn't exist, or **403** if it exists but the caller's department doesn't match and they're not a member/admin — deliberately indistinguishable from the caller's perspective in some flows, since project existence within another department usually shouldn't be discoverable.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getProjectByKey)

	huma.Register(api, huma.Operation{
		OperationID: "list-edges",
		Method:      http.MethodGet,
		Path:        "/v1/edges",
		Summary:     "List edge nodes by project",
		Tags:        []string{"Edges"},
		Description: `Lists edge devices. Pass ` + "`?project_id=<uuid>`" + ` to scope to one project (equivalent to list-project-edges, but keyed by internal ID instead of project_key); omit it to list across all projects up to ` + "`?limit=`" + ` (default 50) — mainly useful for admin-style tooling, since it doesn't apply the same department-scoping the project-scoped endpoints do.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listEdges)

	huma.Register(api, huma.Operation{
		OperationID: "dashboard-summary",
		Method:      http.MethodGet,
		Path:        "/v1/dashboard/summary",
		Summary:     "Dashboard aggregate stats",
		Tags:        []string{"Dashboard"},
		Description: `Returns the small set of numbers shown on the main dashboard landing page: total projects visible to the caller, and total/online/offline counts across every edge device in the system (not scoped by department — this part is system-wide by design, so the dashboard can show overall fleet health at a glance).

Online/offline here is the edge's raw stored ` + "`status`" + ` column, not the staleness-checked "effective" status the Process Flow health endpoint computes — a device that crashed without reporting offline may still count as "online" here until its next failed heartbeat is detected elsewhere.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.summary)

	// ── Project mutations ───────────────────────────────────────────────────

	huma.Register(api, huma.Operation{
		OperationID: "update-project",
		Method:      http.MethodPatch,
		Path:        "/v1/projects/{project_key}",
		Summary:     "Update project name / description",
		Tags:        []string{"Projects"},
		Description: `Updates a project's ` + "`name`" + ` and/or ` + "`description`" + `. This is a full overwrite of both fields (send the current value for whichever one you're not changing, not an empty string) — there is no partial-field-omission support despite the PATCH method. ` + "`project_key`" + `, department, and status are not editable through this endpoint.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.updateProject)

	huma.Register(api, huma.Operation{
		OperationID: "delete-project",
		Method:      http.MethodDelete,
		Path:        "/v1/projects/{project_key}",
		Summary:     "Delete a project",
		Tags:        []string{"Projects"},
		Description: `Permanently deletes a project. This cascades at the database level to everything scoped under it — datasets, images, annotations, labels, training jobs, model versions, edges, and its Process Flow diagram — there is no soft-delete or recovery for any of that. Only the project's own department (or an admin) can delete it.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.deleteProject)

	huma.Register(api, huma.Operation{
		OperationID: "list-project-members", Method: http.MethodGet,
		Path: "/v1/projects/{project_key}/members", Summary: "List project members",
		Tags: []string{"Projects"}, Middlewares: huma.Middlewares{requireAuth},
	}, h.listProjectMembers)
	huma.Register(api, huma.Operation{
		OperationID: "add-project-member", Method: http.MethodPost,
		Path: "/v1/projects/{project_key}/members", Summary: "Add or update a project member",
		Tags: []string{"Projects"}, Middlewares: huma.Middlewares{requireAuth},
	}, h.addProjectMember)
	huma.Register(api, huma.Operation{
		OperationID: "update-project-member", Method: http.MethodPatch,
		Path: "/v1/projects/{project_key}/members/{user_id}", Summary: "Change a project member role",
		Tags: []string{"Projects"}, Middlewares: huma.Middlewares{requireAuth},
	}, h.updateProjectMember)
	huma.Register(api, huma.Operation{
		OperationID: "remove-project-member", Method: http.MethodDelete,
		Path: "/v1/projects/{project_key}/members/{user_id}", Summary: "Remove a project member",
		Tags: []string{"Projects"}, Middlewares: huma.Middlewares{requireAuth},
	}, h.removeProjectMember)

	// ── Per-project edge CRUD ───────────────────────────────────────────────

	huma.Register(api, huma.Operation{
		OperationID: "list-project-edges",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/edges",
		Summary:     "List edges for a project",
		Tags:        []string{"Edges"},
		Description: `Lists every edge device registered under one project, keyed by its ` + "`project_key`" + ` in the URL (the frontend-facing equivalent of list-edges' ` + "`?project_id=`" + ` filter, but with normal department-scoped access control applied via the project lookup). Each edge includes its live ` + "`status`" + `, ` + "`last_heartbeat_at`" + `, and device metadata — this is what backs the project's Edge tab.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listProjectEdges)

	huma.Register(api, huma.Operation{
		OperationID: "register-edge",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/edges",
		Summary:     "Register a new edge device",
		Tags:        []string{"Edges"},
		Description: `Registers a new edge device under a project from the web UI (as opposed to an edge self-registering via ` + "`POST /v1/edge/register`" + ` with the system-wide SERVICE_TOKEN — this is the human-driven equivalent, used when someone adds a device through the Edge tab).

` + "`edge_key`" + ` is the device's stable identifier, chosen by the caller and used by the physical device to authenticate — it cannot be changed later. The response includes a freshly generated API ` + "`token`" + ` in plaintext **exactly once** — it's stored only as a hash server-side, so this response is the only chance to see/copy it. If it's lost, the only recovery is rotate-edge-token, which invalidates the old one and issues a new one.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.registerEdge)

	huma.Register(api, huma.Operation{
		OperationID: "get-edge",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/edges/{edge_key}",
		Summary:     "Get one edge with its cameras",
		Tags:        []string{"Edges"},
		Description: `Fetches a single edge device by its edge_key, with its full camera list inlined — the project-scoped, non-admin equivalent of admin-list-edges' per-edge shape, used wherever a caller needs to pick a camera_id (e.g. the capture-requests flow) without already knowing the camera's ID. Camera entries never include rtsp_url or any credential — only id, camera_key, name, enabled, and status.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getEdge)

	huma.Register(api, huma.Operation{
		OperationID: "delete-edge",
		Method:      http.MethodDelete,
		Path:        "/v1/projects/{project_key}/edges/{edge_key}",
		Summary:     "Delete an edge device",
		Tags:        []string{"Edges"},
		Description: `Permanently removes an edge device (and its cameras, cascade-deleted) from the project. The device's own API token stops working immediately — if it's still running, its next heartbeat will get 401 Unauthorized. Any Process Flow diagram node still referencing this edge's ID will render as an orphaned/"removed" node client-side rather than erroring, since the diagram doesn't hard-delete references on its own.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.deleteEdge)

	huma.Register(api, huma.Operation{
		OperationID: "rotate-edge-token",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/edges/{edge_key}/rotate-token",
		Summary:     "Rotate the API token of an edge device",
		Tags:        []string{"Edges"},
		Description: `Issues a brand new API token for an existing edge device and immediately invalidates the old one — use this if a token may have leaked, or if register-edge's one-time token display was missed/lost. Like registration, the new token is only ever returned in plaintext in this response; the device must be reconfigured with it before its next heartbeat, or it will start failing auth.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.rotateEdgeToken)

	// ── Admin ───────────────────────────────────────────────────────────────

	huma.Register(api, huma.Operation{
		OperationID: "admin-list-edges",
		Method:      http.MethodGet,
		Path:        "/v1/admin/edges",
		Summary:     "List all edges with cameras (admin)",
		Tags:        []string{"Edges"},
		Description: `Admin-only, system-wide view: every edge device across every project (not department-scoped), each with its full list of cameras and its parent project's name inlined — built for a global fleet-monitoring screen where an admin needs to see everything at once rather than drilling into one project at a time. ` + "`?limit=`" + ` defaults to 200. Returns 403 for non-admins.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminListEdges)

	huma.Register(api, huma.Operation{
		OperationID: "admin-register-edge",
		Method:      http.MethodPost,
		Path:        "/v1/admin/edges",
		Summary:     "Register an Edge in the central registry",
		Tags:        []string{"Edges"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminRegisterEdge)

	huma.Register(api, huma.Operation{
		OperationID: "admin-assign-edge",
		Method:      http.MethodPut,
		Path:        "/v1/admin/edges/{edge_key}/assignment",
		Summary:     "Assign an Edge to a project",
		Tags:        []string{"Edges"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminAssignEdge)

	huma.Register(api, huma.Operation{
		OperationID: "admin-unassign-edge",
		Method:      http.MethodDelete,
		Path:        "/v1/admin/edges/{edge_key}/assignment",
		Summary:     "Remove an Edge project assignment",
		Tags:        []string{"Edges"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminUnassignEdge)

	huma.Register(api, huma.Operation{
		OperationID: "admin-set-edge-access",
		Method:      http.MethodPatch,
		Path:        "/v1/admin/edges/{edge_key}/access",
		Summary:     "Enable or disable Edge API access",
		Tags:        []string{"Edges"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminSetEdgeAccess)

	huma.Register(api, huma.Operation{
		OperationID: "admin-rename-edge",
		Method:      http.MethodPatch,
		Path:        "/v1/admin/edges/{edge_key}",
		Summary:     "Change an Edge display name",
		Tags:        []string{"Edges"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminRenameEdge)

	huma.Register(api, huma.Operation{
		OperationID: "admin-rotate-edge-token",
		Method:      http.MethodPost,
		Path:        "/v1/admin/edges/{edge_key}/rotate-token",
		Summary:     "Rotate an Edge API token",
		Tags:        []string{"Edges"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminRotateEdgeToken)

	huma.Register(api, huma.Operation{
		OperationID: "admin-delete-edge",
		Method:      http.MethodDelete,
		Path:        "/v1/admin/edges/{edge_key}",
		Summary:     "Delete an Edge from the registry",
		Tags:        []string{"Edges"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminDeleteEdge)
}

func (h *DashboardHandler) createProject(ctx context.Context, input *CreateProjectInput) (*ProjectOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	deptID := ""
	if input.Body.DepartmentID != nil {
		deptID = *input.Body.DepartmentID
	}
	p, err := h.projectUC.Create(ctx, input.Body.ProjectKey, input.Body.Name, input.Body.Description, input.Body.TaskType, deptID, caller)
	if err != nil {
		if err == projectuc.ErrKeyTaken {
			return nil, huma.Error409Conflict("project key already exists")
		}
		return nil, huma.Error500InternalServerError("failed to create project")
	}
	out := &ProjectOutput{}
	out.Body.Data = p
	return out, nil
}

func (h *DashboardHandler) getProjectByKey(ctx context.Context, input *ProjectByKeyInput) (*ProjectOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		switch err {
		case projectuc.ErrNotFound:
			return nil, huma.Error404NotFound("project not found")
		case projectuc.ErrForbidden:
			return nil, huma.Error403Forbidden("access denied")
		}
		return nil, huma.Error500InternalServerError("failed to get project")
	}
	out := &ProjectOutput{}
	out.Body.Data = p
	return out, nil
}

func (h *DashboardHandler) listProjects(ctx context.Context, input *ProjectListInput) (*ProjectListOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	limit := input.Limit
	if limit == 0 {
		limit = 20
	}
	projects, total, err := h.projectUC.List(ctx, caller, input.Status, input.DepartmentID, limit, input.Offset)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list projects")
	}
	out := &ProjectListOutput{}
	out.Body.Data = projects
	out.Body.Total = total
	return out, nil
}

func (h *DashboardHandler) listEdges(ctx context.Context, input *EdgeListInput) (*EdgeListOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	// The unscoped UUID-based endpoint exposes fleet inventory and is retained
	// only for admin tooling. Project users use /projects/{project_key}/edges.
	if !claims.IsAdmin {
		return nil, huma.Error403Forbidden("admin only")
	}
	var (
		edges []domain.Edge
		err   error
	)
	if input.ProjectID != "" {
		edges, err = h.edgeUC.ListByProject(ctx, input.ProjectID)
	} else {
		limit := input.Limit
		if limit <= 0 {
			limit = 50
		}
		edges, err = h.edgeUC.ListAll(ctx, limit)
	}
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list edges")
	}
	out := &EdgeListOutput{}
	out.Body.Data = edges
	return out, nil
}

func (h *DashboardHandler) summary(ctx context.Context, input *struct{}) (*DashboardSummaryOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	_, projectsTotal, err := h.projectUC.List(ctx, caller, "", "", 1, 0)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to get summary")
	}

	edges, err := h.edgeUC.ListAll(ctx, 1000)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to get edges")
	}

	online, offline := 0, 0
	for _, e := range edges {
		if e.Status == domain.EdgeStatusOnline {
			online++
		} else {
			offline++
		}
	}

	out := &DashboardSummaryOutput{}
	out.Body.Data = DashboardSummary{
		ProjectsTotal: projectsTotal,
		EdgesTotal:    len(edges),
		EdgesOnline:   online,
		EdgesOffline:  offline,
	}
	return out, nil
}

// ── Project mutations ────────────────────────────────────────────────────────

func (h *DashboardHandler) updateProject(ctx context.Context, input *UpdateProjectInput) (*ProjectOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	p, err := h.projectUC.Update(ctx, input.ProjectKey, input.Body.Name, input.Body.Description, input.Body.TaskType, caller)
	if err != nil {
		switch err {
		case projectuc.ErrNotFound:
			return nil, huma.Error404NotFound("project not found")
		case projectuc.ErrForbidden:
			return nil, huma.Error403Forbidden("access denied")
		}
		return nil, huma.Error500InternalServerError("failed to update project")
	}
	out := &ProjectOutput{}
	out.Body.Data = p
	return out, nil
}

func (h *DashboardHandler) deleteProject(ctx context.Context, input *ProjectByKeyInput) (*struct{}, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	if err := h.projectUC.Delete(ctx, input.ProjectKey, caller); err != nil {
		switch err {
		case projectuc.ErrNotFound:
			return nil, huma.Error404NotFound("project not found")
		case projectuc.ErrForbidden:
			return nil, huma.Error403Forbidden("access denied")
		}
		return nil, huma.Error500InternalServerError("failed to delete project")
	}
	return nil, nil
}

// ── Per-project edge CRUD ────────────────────────────────────────────────────

func projectCaller(ctx context.Context) (projectuc.Caller, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return projectuc.Caller{}, huma.Error401Unauthorized("unauthorized")
	}
	return projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}, nil
}

func (h *DashboardHandler) projectForMembers(ctx context.Context, key string, caller projectuc.Caller) (*domain.Project, error) {
	p, err := h.projectUC.GetByKey(ctx, key, caller)
	if err == projectuc.ErrForbidden {
		return nil, huma.Error403Forbidden("access denied")
	}
	if err != nil || p == nil {
		return nil, huma.Error404NotFound("project not found")
	}
	return p, nil
}

func (h *DashboardHandler) listProjectMembers(ctx context.Context, input *ProjectByKeyInput) (*ProjectMembersOutput, error) {
	caller, err := projectCaller(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectForMembers(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, err
	}
	members, err := h.projectUC.ListMembers(ctx, p.ID, caller)
	if err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	out := &ProjectMembersOutput{}
	out.Body.Data = members
	return out, nil
}

func (h *DashboardHandler) addProjectMember(ctx context.Context, input *AddProjectMemberInput) (*struct{}, error) {
	caller, err := projectCaller(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectForMembers(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, err
	}
	role := input.Body.Role
	if role == "" {
		role = domain.ProjectRoleMember
	}
	if err := h.projectUC.AddMemberByEmployeeID(ctx, p.ID, caller, input.Body.EmployeeID, role); err != nil {
		if err == projectuc.ErrForbidden {
			return nil, huma.Error403Forbidden("project owner or admin required")
		}
		return nil, huma.Error400BadRequest("active employee not found or role is invalid")
	}
	return nil, nil
}

func (h *DashboardHandler) updateProjectMember(ctx context.Context, input *UpdateProjectMemberInput) (*struct{}, error) {
	caller, err := projectCaller(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectForMembers(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, err
	}
	if err := h.projectUC.UpdateMemberRole(ctx, p.ID, caller, input.UserID, input.Body.Role); err != nil {
		if err == projectuc.ErrForbidden {
			return nil, huma.Error403Forbidden("project owner or admin required")
		}
		return nil, huma.Error400BadRequest(err.Error())
	}
	return nil, nil
}

func (h *DashboardHandler) removeProjectMember(ctx context.Context, input *ProjectMemberInput) (*struct{}, error) {
	caller, err := projectCaller(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectForMembers(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, err
	}
	if err := h.projectUC.RemoveMember(ctx, p.ID, caller, input.UserID); err != nil {
		if err == projectuc.ErrForbidden {
			return nil, huma.Error403Forbidden("project owner or admin required")
		}
		return nil, huma.Error400BadRequest(err.Error())
	}
	return nil, nil
}

func (h *DashboardHandler) listProjectEdges(ctx context.Context, input *ProjectEdgeListInput) (*ProjectEdgeListOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		switch err {
		case projectuc.ErrNotFound:
			return nil, huma.Error404NotFound("project not found")
		case projectuc.ErrForbidden:
			return nil, huma.Error403Forbidden("access denied")
		}
		return nil, huma.Error500InternalServerError("failed to get project")
	}
	edges, err := h.edgeUC.ListByProject(ctx, p.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list edges")
	}
	out := &ProjectEdgeListOutput{}
	out.Body.Data = edges
	return out, nil
}

func (h *DashboardHandler) registerEdge(ctx context.Context, input *RegisterEdgeInput) (*RegisterEdgeOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if !claims.IsAdmin {
		return nil, huma.Error403Forbidden("admin only")
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		switch err {
		case projectuc.ErrNotFound:
			return nil, huma.Error404NotFound("project not found")
		case projectuc.ErrForbidden:
			return nil, huma.Error403Forbidden("access denied")
		}
		return nil, huma.Error500InternalServerError("failed to get project")
	}
	deviceType := input.Body.DeviceType
	if deviceType == "" {
		deviceType = domain.DeviceTypeComputerRuntime
	}
	edge, token, err := h.edgeUC.RegisterInventory(ctx, p.ID, input.Body.EdgeKey, input.Body.Name, input.Body.EdgeModel, input.Body.SerialNumber, deviceType)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to register edge")
	}
	out := &RegisterEdgeOutput{}
	out.Body.Data = edge
	out.Body.Token = token
	return out, nil
}

func (h *DashboardHandler) getEdge(ctx context.Context, input *EdgeKeyInput) (*EdgeWithCamerasOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	project, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		if err == projectuc.ErrForbidden {
			return nil, huma.Error403Forbidden("access denied")
		}
		return nil, huma.Error404NotFound("project not found")
	}
	edge, err := h.edgeUC.GetByKey(ctx, input.EdgeKey)
	if err != nil || edge == nil || edge.AssignedProjectID() != project.ID {
		return nil, huma.Error404NotFound("edge not found")
	}
	cameras, err := h.edgeUC.ListCameras(ctx, edge.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list cameras")
	}

	out := &EdgeWithCamerasOutput{}
	out.Body.Data.Edge = *edge
	out.Body.Data.Cameras = make([]EdgeCameraDTO, len(cameras))
	for i, c := range cameras {
		out.Body.Data.Cameras[i] = EdgeCameraDTO{
			ID: c.ID, EdgeID: c.EdgeID, CameraKey: c.CameraKey, Name: c.Name, Enabled: c.Enabled, Status: c.Status,
		}
	}
	return out, nil
}

func (h *DashboardHandler) deleteEdge(ctx context.Context, input *EdgeKeyInput) (*struct{}, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if !claims.IsAdmin {
		return nil, huma.Error403Forbidden("admin only")
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	project, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		if err == projectuc.ErrForbidden {
			return nil, huma.Error403Forbidden("access denied")
		}
		return nil, huma.Error404NotFound("project not found")
	}
	edge, err := h.edgeUC.GetByKey(ctx, input.EdgeKey)
	if err != nil || edge == nil || edge.AssignedProjectID() != project.ID {
		return nil, huma.Error404NotFound("edge not found")
	}
	if err := h.edgeUC.DeleteByKey(ctx, input.EdgeKey); err != nil {
		if err == edgeuc.ErrNotFound {
			return nil, huma.Error404NotFound("edge not found")
		}
		if err == edgeuc.ErrActiveDeployments {
			return nil, huma.Error409Conflict("stop active deployments before deleting this edge")
		}
		if err == edgeuc.ErrBoundWorkflow {
			return nil, huma.Error409Conflict("a workflow belongs to this edge; delete or archive it first")
		}
		return nil, huma.Error500InternalServerError("failed to delete edge")
	}
	return nil, nil
}

func (h *DashboardHandler) rotateEdgeToken(ctx context.Context, input *EdgeKeyInput) (*RotateTokenOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if !claims.IsAdmin {
		return nil, huma.Error403Forbidden("admin only")
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	project, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		if err == projectuc.ErrForbidden {
			return nil, huma.Error403Forbidden("access denied")
		}
		return nil, huma.Error404NotFound("project not found")
	}
	existing, err := h.edgeUC.GetByKey(ctx, input.EdgeKey)
	if err != nil || existing == nil || existing.AssignedProjectID() != project.ID {
		return nil, huma.Error404NotFound("edge not found")
	}
	edge, token, err := h.edgeUC.RotateToken(ctx, input.EdgeKey)
	if err != nil {
		if err == edgeuc.ErrNotFound {
			return nil, huma.Error404NotFound("edge not found")
		}
		return nil, huma.Error500InternalServerError("failed to rotate token")
	}
	out := &RotateTokenOutput{}
	out.Body.Data = edge
	out.Body.Token = token
	return out, nil
}

// ── Admin ────────────────────────────────────────────────────────────────────

func (h *DashboardHandler) adminListEdges(ctx context.Context, input *EdgeListInput) (*AdminEdgeListOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if !claims.IsAdmin {
		return nil, huma.Error403Forbidden("admin only")
	}
	limit := input.Limit
	if limit <= 0 {
		limit = 200
	}
	edges, err := h.edgeUC.ListAllWithDetails(ctx, limit)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list edges")
	}
	out := &AdminEdgeListOutput{}
	out.Body.Data = make([]AdminEdgeDTO, len(edges))
	for i, edge := range edges {
		cameras := make([]EdgeCameraDTO, len(edge.Cameras))
		for j, camera := range edge.Cameras {
			cameras[j] = EdgeCameraDTO{
				ID: camera.ID, EdgeID: camera.EdgeID, CameraKey: camera.CameraKey,
				Name: camera.Name, Enabled: camera.Enabled, Status: camera.Status,
			}
		}
		out.Body.Data[i] = AdminEdgeDTO{
			Edge: edge.Edge, Cameras: cameras,
			ProjectName: edge.ProjectName, ProjectKey: edge.ProjectKey,
		}
	}
	return out, nil
}

func adminClaims(ctx context.Context) (*domain.TokenClaims, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if !claims.IsAdmin {
		return nil, huma.Error403Forbidden("admin only")
	}
	return claims, nil
}

func (h *DashboardHandler) adminRegisterEdge(ctx context.Context, input *AdminRegisterEdgeInput) (*RegisterEdgeOutput, error) {
	claims, authErr := adminClaims(ctx)
	if authErr != nil {
		return nil, authErr
	}
	if input.Body.EdgeKey == "" || input.Body.Name == "" || input.Body.EdgeModel == "" || input.Body.SerialNumber == "" {
		return nil, huma.Error400BadRequest("edge_key, name, edge_model, and serial_number are required")
	}
	projectID := ""
	if input.Body.ProjectKey != "" {
		project, err := h.projectUC.GetByKey(ctx, input.Body.ProjectKey, projectuc.Caller{UserID: claims.UserID, IsAdmin: true})
		if err != nil {
			return nil, huma.Error404NotFound("project not found")
		}
		projectID = project.ID
	}
	deviceType := input.Body.DeviceType
	if deviceType == "" {
		deviceType = domain.DeviceTypeComputerRuntime
	}
	edge, token, err := h.edgeUC.RegisterInventory(ctx, projectID, input.Body.EdgeKey, input.Body.Name, input.Body.EdgeModel, input.Body.SerialNumber, deviceType)
	if err != nil {
		return nil, huma.Error409Conflict("edge key or serial number already exists")
	}
	if projectID != "" {
		edge, err = h.edgeUC.AssignToProject(ctx, edge.EdgeKey, projectID, claims.UserID)
		if err != nil {
			return nil, huma.Error500InternalServerError("failed to assign edge")
		}
	}
	out := &RegisterEdgeOutput{}
	out.Body.Data, out.Body.Token = edge, token
	return out, nil
}

func (h *DashboardHandler) adminAssignEdge(ctx context.Context, input *AdminEdgeAssignmentInput) (*ProjectOutput, error) {
	claims, authErr := adminClaims(ctx)
	if authErr != nil {
		return nil, authErr
	}
	project, err := h.projectUC.GetByKey(ctx, input.Body.ProjectKey, projectuc.Caller{UserID: claims.UserID, IsAdmin: true})
	if err != nil {
		return nil, huma.Error404NotFound("project not found")
	}
	if _, err := h.edgeUC.AssignToProject(ctx, input.EdgeKey, project.ID, claims.UserID); err != nil {
		if err == edgeuc.ErrNotFound {
			return nil, huma.Error404NotFound("edge not found")
		}
		if err == edgeuc.ErrActiveDeployments {
			return nil, huma.Error409Conflict("stop active deployments before reassigning this edge")
		}
		if err == edgeuc.ErrBoundWorkflow {
			return nil, huma.Error409Conflict("a workflow belongs to this edge; delete or archive it first")
		}
		return nil, huma.Error500InternalServerError("failed to assign edge")
	}
	out := &ProjectOutput{}
	out.Body.Data = project
	return out, nil
}

func (h *DashboardHandler) adminUnassignEdge(ctx context.Context, input *AdminEdgeKeyInput) (*struct{}, error) {
	if _, err := adminClaims(ctx); err != nil {
		return nil, err
	}
	if _, err := h.edgeUC.UnassignFromProject(ctx, input.EdgeKey); err != nil {
		if err == edgeuc.ErrNotFound {
			return nil, huma.Error404NotFound("edge not found")
		}
		if err == edgeuc.ErrActiveDeployments {
			return nil, huma.Error409Conflict("stop active deployments before unassigning this edge")
		}
		if err == edgeuc.ErrBoundWorkflow {
			return nil, huma.Error409Conflict("a workflow belongs to this edge; delete or archive it first")
		}
		return nil, huma.Error500InternalServerError("failed to unassign edge")
	}
	return nil, nil
}

func (h *DashboardHandler) adminSetEdgeAccess(ctx context.Context, input *AdminEdgeAccessInput) (*RegisterEdgeOutput, error) {
	if _, err := adminClaims(ctx); err != nil {
		return nil, err
	}
	edge, err := h.edgeUC.SetAccess(ctx, input.EdgeKey, input.Body.AccessStatus)
	if err != nil {
		if err == edgeuc.ErrNotFound {
			return nil, huma.Error404NotFound("edge not found")
		}
		if err == edgeuc.ErrInvalidAccess {
			return nil, huma.Error400BadRequest("access_status must be active or disabled")
		}
		return nil, huma.Error500InternalServerError("failed to update edge access")
	}
	out := &RegisterEdgeOutput{}
	out.Body.Data = edge
	return out, nil
}

func (h *DashboardHandler) adminRenameEdge(ctx context.Context, input *AdminEdgeRenameInput) (*RegisterEdgeOutput, error) {
	if _, err := adminClaims(ctx); err != nil {
		return nil, err
	}
	edge, err := h.edgeUC.Rename(ctx, input.EdgeKey, input.Body.Name)
	if err != nil {
		switch err {
		case edgeuc.ErrNotFound:
			return nil, huma.Error404NotFound("edge not found")
		case edgeuc.ErrInvalidName:
			return nil, huma.Error400BadRequest(edgeuc.ErrInvalidName.Error())
		}
		return nil, huma.Error500InternalServerError("failed to rename edge")
	}
	out := &RegisterEdgeOutput{}
	out.Body.Data = edge
	return out, nil
}

func (h *DashboardHandler) adminRotateEdgeToken(ctx context.Context, input *AdminEdgeKeyInput) (*RotateTokenOutput, error) {
	if _, err := adminClaims(ctx); err != nil {
		return nil, err
	}
	edge, token, err := h.edgeUC.RotateToken(ctx, input.EdgeKey)
	if err != nil {
		if err == edgeuc.ErrNotFound {
			return nil, huma.Error404NotFound("edge not found")
		}
		return nil, huma.Error500InternalServerError("failed to rotate token")
	}
	out := &RotateTokenOutput{}
	out.Body.Data, out.Body.Token = edge, token
	return out, nil
}

func (h *DashboardHandler) adminDeleteEdge(ctx context.Context, input *AdminEdgeKeyInput) (*struct{}, error) {
	if _, err := adminClaims(ctx); err != nil {
		return nil, err
	}
	if err := h.edgeUC.DeleteByKey(ctx, input.EdgeKey); err != nil {
		if err == edgeuc.ErrNotFound {
			return nil, huma.Error404NotFound("edge not found")
		}
		if err == edgeuc.ErrActiveDeployments {
			return nil, huma.Error409Conflict("stop active deployments before deleting this edge")
		}
		if err == edgeuc.ErrBoundWorkflow {
			return nil, huma.Error409Conflict("a workflow belongs to this edge; delete or archive it first")
		}
		return nil, huma.Error500InternalServerError("failed to delete edge")
	}
	return nil, nil
}

// requireAuth — Huma middleware ที่ wrap pkg/middleware.Auth
func requireAuth(ctx huma.Context, next func(huma.Context)) {
	claims := middleware.ClaimsFrom(ctx.Context())
	if claims == nil {
		ctx.SetStatus(http.StatusUnauthorized)
		return
	}
	next(ctx)
}
