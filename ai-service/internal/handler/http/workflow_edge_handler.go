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

// SetWorkflowEdgeInput changes a workflow's Edge. An empty edge_id clears it, which frees the Edge
// for another workflow.
type SetWorkflowEdgeInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	Body        struct {
		EdgeID string `json:"edge_id"`
	}
}

func (h *WorkflowHandler) registerSetWorkflowEdge(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "set-workflow-edge",
		Method:      http.MethodPut,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/edge",
		Summary:     "Move a workflow to another free Edge, or clear its Edge (empty edge_id)",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.setWorkflowEdge)
}

// setWorkflowEdge moves a workflow to another free Edge or leaves it without one. It is refused while
// a deployment of the workflow is still on its Edge. Camera nodes cannot keep a camera or zones that
// belong to the old Edge, so the draft is rewritten in the same step (retargetCameraEdge).
func (h *WorkflowHandler) setWorkflowEdge(ctx context.Context, input *SetWorkflowEdgeInput) (*WorkflowOutput, error) {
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
	current := ""
	if w.EdgeID != nil {
		current = *w.EdgeID
	}
	if input.Body.EdgeID == current {
		out := &WorkflowOutput{}
		out.Body.Data = w
		return out, nil
	}
	if input.Body.EdgeID != "" {
		if err := h.requireProjectEdge(ctx, p.ID, input.Body.EdgeID); err != nil {
			return nil, err
		}
	}
	draft := retargetCameraEdge(w.DraftJSON, input.Body.EdgeID)
	if err := h.workflowUC.SetEdge(ctx, w, input.Body.EdgeID, draft, claims.UserID); err != nil {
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
	case errors.Is(err, workflowuc.ErrHasLiveDeployments):
		return huma.Error409Conflict("remove this workflow's deployments from their Edge before changing its Edge")
	case errors.Is(err, workflowuc.ErrNotFound):
		return huma.Error404NotFound("workflow not found")
	case errors.Is(err, workflowuc.ErrConflict):
		// Two writes can hit a unique key or a stale draft; the caller's own context says which.
		return huma.Error409Conflict("the workflow was changed or a workflow with this key already exists; reload and try again")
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

// retargetCameraEdge rewrites a draft for a new Edge (edgeID "" = no Edge). An Edge-camera node loses
// its camera_key and zones, which belong to a camera of the old Edge, and is pointed at the new Edge
// (or loses its Edge when cleared). Direct RTSP nodes are left alone. Unparseable input is returned as is.
func retargetCameraEdge(definition json.RawMessage, edgeID string) json.RawMessage {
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
		config, _ := data["config"].(map[string]any)
		if toolType == camerasToolType && config != nil {
			// The cameras listed belong to the old Edge; the editor lists the new Edge's cameras itself.
			config["cameras"] = []any{}
			changed = true
			continue
		}
		if toolType != "camera" || config == nil {
			continue
		}
		if mode, _ := config["connection_mode"].(string); mode == "direct_rtsp" {
			continue
		}
		delete(config, "camera_key")
		delete(config, "zones")
		if edgeID == "" {
			delete(config, "edge_id")
		} else {
			config["edge_id"] = edgeID
		}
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
