package edge

import (
	"ai-service/internal/domain"
	"context"
	"testing"
)

type edgeRepoStub struct {
	edge                 *domain.Edge
	hasActiveDeployments bool
}

func (r *edgeRepoStub) CreateEdge(context.Context, *domain.Edge) error            { return nil }
func (r *edgeRepoStub) GetEdgeByID(context.Context, string) (*domain.Edge, error) { return r.edge, nil }
func (r *edgeRepoStub) GetEdgeByKey(context.Context, string) (*domain.Edge, error) {
	return r.edge, nil
}
func (r *edgeRepoStub) GetEdgeByTokenHash(context.Context, string) (*domain.Edge, error) {
	return r.edge, nil
}
func (r *edgeRepoStub) ListEdges(context.Context, string) ([]domain.Edge, error) { return nil, nil }
func (r *edgeRepoStub) ListAllEdges(context.Context, int) ([]domain.Edge, error) { return nil, nil }
func (r *edgeRepoStub) ListAllEdgesWithDetails(context.Context, int) ([]domain.EdgeWithCameras, error) {
	return nil, nil
}
func (r *edgeRepoStub) UpdateEdgeHeartbeat(context.Context, string, []byte, string, string, string, string) error {
	return nil
}
func (r *edgeRepoStub) UpdateEdgeStatus(context.Context, string, string) error { return nil }
func (r *edgeRepoStub) UpdateEdgeToken(context.Context, string, string) error  { return nil }
func (r *edgeRepoStub) AssignEdgeToProject(_ context.Context, _, projectID, assignedBy string) error {
	r.edge.ProjectID, r.edge.AssignedBy = &projectID, &assignedBy
	return nil
}
func (r *edgeRepoStub) UnassignEdgeFromProject(context.Context, string) error {
	r.edge.ProjectID, r.edge.AssignedBy, r.edge.AssignedAt = nil, nil, nil
	return nil
}
func (r *edgeRepoStub) UpdateEdgeAccess(_ context.Context, _ string, status string) error {
	r.edge.AccessStatus = status
	return nil
}
func (r *edgeRepoStub) HasActiveEdgeDeployments(context.Context, string) (bool, error) {
	return r.hasActiveDeployments, nil
}
func (r *edgeRepoStub) DeleteEdge(context.Context, string) error           { return nil }
func (r *edgeRepoStub) CreateCamera(context.Context, *domain.Camera) error { return nil }
func (r *edgeRepoStub) GetCameraByID(context.Context, string) (*domain.Camera, error) {
	return nil, nil
}
func (r *edgeRepoStub) GetCameraByKey(context.Context, string, string) (*domain.Camera, error) {
	return nil, nil
}
func (r *edgeRepoStub) ListCameras(context.Context, string) ([]domain.Camera, error) { return nil, nil }
func (r *edgeRepoStub) UpdateCamera(context.Context, *domain.Camera) error           { return nil }
func (r *edgeRepoStub) UpdateCameraStatus(context.Context, string, string) error     { return nil }
func (r *edgeRepoStub) DeleteCamera(context.Context, string) error                   { return nil }

func TestDisabledEdgeTokenIsRejected(t *testing.T) {
	repo := &edgeRepoStub{edge: &domain.Edge{ID: "edge-1", AccessStatus: domain.EdgeAccessDisabled}}
	_, err := New(repo).ValidateToken(context.Background(), "token")
	if err != ErrAccessDisabled {
		t.Fatalf("expected ErrAccessDisabled, got %v", err)
	}
}

func TestAssignAndUnassignProject(t *testing.T) {
	repo := &edgeRepoStub{edge: &domain.Edge{ID: "edge-1", EdgeKey: "factory-edge", AccessStatus: domain.EdgeAccessActive}}
	uc := New(repo)
	edge, err := uc.AssignToProject(context.Background(), "factory-edge", "project-1", "admin-1")
	if err != nil || edge.AssignedProjectID() != "project-1" {
		t.Fatalf("assignment failed: edge=%+v err=%v", edge, err)
	}
	edge, err = uc.UnassignFromProject(context.Background(), "factory-edge")
	if err != nil || edge.ProjectID != nil {
		t.Fatalf("unassignment failed: edge=%+v err=%v", edge, err)
	}
}

func TestSetAccessRejectsUnknownState(t *testing.T) {
	repo := &edgeRepoStub{edge: &domain.Edge{ID: "edge-1", AccessStatus: domain.EdgeAccessActive}}
	if _, err := New(repo).SetAccess(context.Background(), "factory-edge", "paused"); err != ErrInvalidAccess {
		t.Fatalf("expected ErrInvalidAccess, got %v", err)
	}
}

func TestUnassignRejectsActiveDeployment(t *testing.T) {
	projectID := "project-1"
	repo := &edgeRepoStub{
		edge:                 &domain.Edge{ID: "edge-1", EdgeKey: "factory-edge", ProjectID: &projectID},
		hasActiveDeployments: true,
	}
	if _, err := New(repo).UnassignFromProject(context.Background(), "factory-edge"); err != ErrActiveDeployments {
		t.Fatalf("expected ErrActiveDeployments, got %v", err)
	}
}
