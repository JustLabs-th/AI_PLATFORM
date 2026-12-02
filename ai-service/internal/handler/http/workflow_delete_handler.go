package http

import (
	"context"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"ai-service/internal/domain"
	workflowuc "ai-service/internal/usecase/workflow"
)

// DeleteWorkflowOutput tells the caller what happened: "deleted" (gone) or "archived"
// (it had been deployed, so its history is kept and it is only hidden from the list).
type DeleteWorkflowOutput struct {
	Body struct {
		Data struct {
			Outcome string `json:"outcome"`
		} `json:"data"`
	}
}

func (h *WorkflowHandler) registerDeleteWorkflow(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "delete-workflow",
		Method:      http.MethodDelete,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}",
		Summary:     "Delete a workflow (archive it when it was ever deployed)",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.deleteWorkflow)
}

// deleteWorkflow is limited to project owners and admins (ProjectActionDelete), like the other
// delete operations; members can edit and deploy but not remove.
func (h *WorkflowHandler) deleteWorkflow(ctx context.Context, input *WorkflowKeyInput) (*DeleteWorkflowOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionDelete); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	outcome, err := h.workflowUC.DeleteWorkflow(ctx, w.ID, claims.UserID)
	if err != nil {
		if errors.Is(err, workflowuc.ErrHasLiveDeployments) {
			return nil, huma.Error409Conflict("remove this workflow's deployments from their Edges before deleting it")
		}
		return nil, huma.Error500InternalServerError("failed to delete workflow")
	}
	out := &DeleteWorkflowOutput{}
	out.Body.Data.Outcome = string(outcome)
	return out, nil
}
