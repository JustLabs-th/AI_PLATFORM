package model

import (
	"context"
	"errors"

	"ai-service/internal/domain"

	"github.com/google/uuid"
)

var (
	// ErrBuiltinModelKey means model_key is an author-typed fixed value such as
	// an Ultralytics built-in name. It is resolved by the Edge, never here.
	ErrBuiltinModelKey = errors.New("model_key is not a project model reference")
	// ErrModelNotAvailable covers both a missing pinned version and one owned by
	// another project, so callers never confirm a UUID they may not see.
	ErrModelNotAvailable = errors.New("model not available")
	ErrNoProjectModels   = errors.New("no trained model versions in this project")
	ErrNoCompatibleModel = errors.New("no model version matches the node task")
)

// ResolveWorkflowModel is the single rule for which model version a Workflow
// Model node runs: a UUID model_key pins that version (it must belong to the
// project); an empty model_key means the newest version whose task matches the
// node. The Edge download, deployment validation and logic generation all call
// this, so what the author is shown is what the Edge actually runs.
func (uc *UseCase) ResolveWorkflowModel(ctx context.Context, projectID, task, modelKey string) (*domain.ModelVersion, error) {
	if task == "" {
		task = "detect"
	}
	if modelKey != "" {
		if _, err := uuid.Parse(modelKey); err != nil {
			return nil, ErrBuiltinModelKey
		}
		version, err := uc.repo.GetModelVersionByID(ctx, modelKey)
		if err != nil {
			return nil, err
		}
		if version == nil || version.ProjectID != projectID {
			return nil, ErrModelNotAvailable
		}
		return version, nil
	}
	versions, err := uc.repo.ListModelVersions(ctx, projectID)
	if err != nil {
		return nil, err
	}
	if len(versions) == 0 {
		return nil, ErrNoProjectModels
	}
	// ListModelVersions is ordered newest first.
	for i := range versions {
		versionTask := versions[i].TaskType
		if versionTask == "" {
			versionTask = "detect"
		}
		if versionTask == task {
			return &versions[i], nil
		}
	}
	return nil, ErrNoCompatibleModel
}
