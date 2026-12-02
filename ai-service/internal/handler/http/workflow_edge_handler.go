package http

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"ai-service/internal/domain"
	workflowuc "ai-service/internal/usecase/workflow"
)

// One Edge, one workflow. A workflow belongs to a single Edge from creation (workflows.edge_id);
// its Camera nodes can only use that Edge's cameras, and Deploy needs no Edge choice.

// AssignWorkflowEdgeInput is for a workflow created before the rule, which has no Edge yet.
type AssignWorkflowEdgeInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	Body        struct {
		EdgeID string `json:"edge_id"`
	}
}

func (h *WorkflowHandler) registerAssignWorkflowEdge(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "assign-workflow-edge",
		Method:      http.MethodPut,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/edge",
		Summary:     "Set the Edge of a workflow that has none (cannot be changed afterwards)",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.assignWorkflowEdge)
}

func (h *WorkflowHandler) assignWorkflowEdge(ctx context.Context, input *AssignWorkflowEdgeInput) (*WorkflowOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	if err := h.requireProjectEdge(ctx, p.ID, input.Body.EdgeID); err != nil {
		return nil, err
	}
	if err := h.workflowUC.AssignEdge(ctx, w.ID, input.Body.EdgeID, claims.UserID); err != nil {
		return nil, workflowEdgeError(err)
	}
	updated, err := h.workflowUC.GetWorkflowByID(ctx, w.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to load workflow")
	}
	out := &WorkflowOutput{}
	out.Body.Data = updated
	return out, nil
}

// requireProjectEdge accepts only an Edge the project owns; any other id looks like "not found".
func (h *WorkflowHandler) requireProjectEdge(ctx context.Context, projectID, edgeID string) error {
	if edgeID == "" {
		return huma.Error422UnprocessableEntity("edge_id is required")
	}
	edge, err := h.edgeUC.GetByID(ctx, edgeID)
	if err != nil || edge == nil || edge.AssignedProjectID() != projectID {
		return huma.Error404NotFound("edge not found")
	}
	return nil
}

// workflowEdgeError turns the usecase's Edge errors into HTTP responses.
func workflowEdgeError(err error) error {
	switch {
	case errors.Is(err, workflowuc.ErrEdgeRequired):
		return huma.Error422UnprocessableEntity("edge_id is required")
	case errors.Is(err, workflowuc.ErrEdgeTaken):
		return huma.Error409Conflict("that Edge already has a workflow")
	case errors.Is(err, workflowuc.ErrEdgeAlreadySet):
		return huma.Error409Conflict("this workflow already belongs to an Edge, which cannot be changed")
	case errors.Is(err, workflowuc.ErrNotFound):
		return huma.Error404NotFound("workflow not found")
	case errors.Is(err, workflowuc.ErrConflict):
		return huma.Error409Conflict("a workflow with this key already exists")
	}
	return huma.Error500InternalServerError("failed to save the workflow's Edge")
}

// lockCameraEdge pins every Edge-camera node of a draft or definition to the workflow's Edge. A node
// that pointed at a different Edge also loses its camera_key, which named a camera of that other Edge.
// Direct RTSP nodes are left alone (Deploy rejects them anyway). Unparseable input is returned as is,
// so the caller's own validation reports the real error.
func lockCameraEdge(definition json.RawMessage, edgeID string) json.RawMessage {
	if edgeID == "" {
		return definition
	}
	var graph map[string]any
	if json.Unmarshal(definition, &graph) != nil {
		return definition
	}
	nodes, _ := graph["nodes"].([]any)
	changed := false
	for _, raw := range nodes {
		node, _ := raw.(map[string]any)
		data, _ := node["data"].(map[string]any)
		if data == nil {
			continue
		}
		toolType, _ := data["toolType"].(string)
		if toolType == "" {
			toolType, _ = node["type"].(string)
		}
		if toolType != "camera" {
			continue
		}
		config, _ := data["config"].(map[string]any)
		if config == nil {
			config = map[string]any{}
			data["config"] = config
		}
		if mode, _ := config["connection_mode"].(string); mode == "direct_rtsp" {
			continue
		}
		if current, _ := config["edge_id"].(string); current == edgeID {
			continue
		} else if current != "" {
			delete(config, "camera_key")
		}
		config["edge_id"] = edgeID
		changed = true
	}
	if !changed {
		return definition
	}
	out, err := json.Marshal(graph)
	if err != nil {
		return definition
	}
	return out
}

// resolveDeploymentEdge decides which Edge a deployment targets: always the workflow's own. A client
// that still sends an edge_id must send that same one.
func resolveDeploymentEdge(workflowEdgeID *string, requested string) (string, error) {
	if workflowEdgeID == nil || *workflowEdgeID == "" {
		return "", errors.New("this workflow has no Edge yet; assign one before deploying")
	}
	if requested != "" && requested != *workflowEdgeID {
		return "", errors.New("this workflow belongs to a different Edge")
	}
	return *workflowEdgeID, nil
}
