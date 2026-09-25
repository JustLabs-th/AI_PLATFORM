package model

import (
	"context"
	"errors"
	"testing"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
)

type fakeModelRepo struct {
	repository.ModelRepository
	versions []domain.ModelVersion
}

func (f *fakeModelRepo) ListModelVersions(_ context.Context, projectID string) ([]domain.ModelVersion, error) {
	var out []domain.ModelVersion
	for _, v := range f.versions {
		if v.ProjectID == projectID {
			out = append(out, v)
		}
	}
	return out, nil
}

func (f *fakeModelRepo) GetModelVersionByID(_ context.Context, id string) (*domain.ModelVersion, error) {
	for i := range f.versions {
		if f.versions[i].ID == id {
			return &f.versions[i], nil
		}
	}
	return nil, nil
}

const (
	pinnedID       = "11111111-1111-1111-1111-111111111111"
	otherProjectID = "22222222-2222-2222-2222-222222222222"
)

func TestResolveWorkflowModel(t *testing.T) {
	// Ordered newest first, matching the repository contract.
	repo := &fakeModelRepo{versions: []domain.ModelVersion{
		{ID: "pose-3", ProjectID: "p1", VersionNum: 3, TaskType: "pose"},
		{ID: "det-2", ProjectID: "p1", VersionNum: 2, TaskType: "detect"},
		{ID: pinnedID, ProjectID: "p1", VersionNum: 1, TaskType: ""},
		{ID: otherProjectID, ProjectID: "p2", VersionNum: 9, TaskType: "detect"},
	}}
	uc := New(repo)
	ctx := context.Background()

	cases := []struct {
		name, project, task, key, wantID string
		wantErr                          error
	}{
		{"latest detect skips newer pose", "p1", "detect", "", "det-2", nil},
		{"empty task means detect", "p1", "", "", "det-2", nil},
		{"latest pose", "p1", "pose", "", "pose-3", nil},
		{"pinned version wins over latest", "p1", "detect", pinnedID, pinnedID, nil},
		{"pinned version of another project is hidden", "p1", "detect", otherProjectID, "", ErrModelNotAvailable},
		{"built-in model name", "p1", "detect", "yolov8n.pt", "", ErrBuiltinModelKey},
		{"no compatible task", "p2", "pose", "", "", ErrNoCompatibleModel},
		{"empty project", "p3", "detect", "", "", ErrNoProjectModels},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := uc.ResolveWorkflowModel(ctx, tc.project, tc.task, tc.key)
			if tc.wantErr != nil {
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("err = %v, want %v", err, tc.wantErr)
				}
				return
			}
			if err != nil || got == nil || got.ID != tc.wantID {
				t.Fatalf("got %+v, %v; want %s", got, err, tc.wantID)
			}
		})
	}
}
