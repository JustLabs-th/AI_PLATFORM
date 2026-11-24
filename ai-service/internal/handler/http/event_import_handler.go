package http

import (
	"context"
	"errors"
	"net/http"

	"ai-service/internal/domain"
	eventimportuc "ai-service/internal/usecase/eventimport"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/middleware"

	"github.com/danielgtaylor/huma/v2"
)

// EventImportHandler copies Event evidence snapshots into a dataset.
type EventImportHandler struct {
	imports  *eventimportuc.UseCase
	projects *projectuc.UseCase
}

type ImportEventsInput struct {
	ProjectKey string `path:"project_key"`
	DatasetID  string `path:"dataset_id"`
	Body       struct {
		EventIDs []string `json:"event_ids" minItems:"1" maxItems:"100"`
	}
}

type ImportEventsOutput struct {
	Body struct {
		Data eventimportuc.ImportResult `json:"data"`
	}
}

func NewEventImportHandler(api huma.API, imports *eventimportuc.UseCase, projects *projectuc.UseCase) {
	h := &EventImportHandler{imports: imports, projects: projects}
	huma.Register(api, huma.Operation{
		OperationID: "import-event-evidence-to-dataset",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/datasets/{dataset_id}/images/from-events",
		Summary:     "Copy Event snapshots into a dataset",
		Tags:        []string{"Datasets"},
		Description: "Copies the snapshot evidence of up to 100 Events into the dataset as images, " +
			"so frames captured in production can be labeled and used to fine-tune a model. The copy stays after the " +
			"Event's retention purge. Importing an Event that is already in the dataset returns the earlier image under " +
			"`existing`. Events without a ready snapshot, or from another project, are listed under `skipped` with a reason. " +
			"Run Auto-Label with `image_ids` on the returned image ids to pre-annotate them.",
		Middlewares: huma.Middlewares{requireAuth},
	}, h.importEvents)
}

func (h *EventImportHandler) importEvents(ctx context.Context, input *ImportEventsInput) (*ImportEventsOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	project, err := h.projects.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projects.Authorize(ctx, project.ID, caller, domain.ProjectActionCreate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	result, err := h.imports.Import(ctx, eventimportuc.Params{
		ProjectID: project.ID,
		DatasetID: input.DatasetID,
		EventIDs:  input.Body.EventIDs,
		CreatedBy: claims.UserID,
	})
	switch {
	case errors.Is(err, eventimportuc.ErrDatasetNotFound):
		return nil, huma.Error404NotFound("dataset not found")
	case errors.Is(err, eventimportuc.ErrNoEvents), errors.Is(err, eventimportuc.ErrTooMany):
		return nil, huma.Error422UnprocessableEntity(err.Error())
	case err != nil:
		return nil, huma.Error500InternalServerError("failed to import events")
	}
	out := &ImportEventsOutput{}
	out.Body.Data = *result
	return out, nil
}
