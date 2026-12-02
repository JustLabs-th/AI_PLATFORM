package edge

import (
	"ai-service/internal/domain"
	"context"
	"encoding/json"
	"strings"
	"testing"
)

type edgeRepoStub struct {
	edge                 *domain.Edge
	hasActiveDeployments bool
	hasLiveWorkflow      bool
	heartbeatMeta        []byte
	renamed              []string
}

func heartbeatHardware(t *testing.T, payload domain.HeartbeatPayload) map[string]any {
	t.Helper()
	repo := &edgeRepoStub{edge: &domain.Edge{ID: "edge-1", AccessStatus: domain.EdgeAccessActive}}
	if _, err := New(repo).Heartbeat(context.Background(), "hash", "10.0.0.5", payload); err != nil {
		t.Fatalf("heartbeat: %v", err)
	}
	var meta map[string]any
	if err := json.Unmarshal(repo.heartbeatMeta, &meta); err != nil {
		t.Fatalf("meta is not JSON: %v", err)
	}
	hw, _ := meta["hardware"].(map[string]any)
	return hw
}

func TestHeartbeatStoresReportedHardware(t *testing.T) {
	hw := heartbeatHardware(t, domain.HeartbeatPayload{Hardware: &domain.EdgeHardware{
		Model: "ASUS PE1100N", Module: "p3767-0000", MAC: "4c:bb:47:28:02:7c", RAM: "16GB", GPU: "Orin (nvgpu)"}})
	if hw["model"] != "ASUS PE1100N" || hw["mac"] != "4c:bb:47:28:02:7c" || hw["ram"] != "16GB" {
		t.Fatalf("hardware not stored: %v", hw)
	}
}

// The body is untrusted and persisted on every beat, so oversized values must be cut.
func TestHeartbeatTruncatesOversizedHardwareFields(t *testing.T) {
	hw := heartbeatHardware(t, domain.HeartbeatPayload{Hardware: &domain.EdgeHardware{Model: strings.Repeat("x", 5000)}})
	if got := len([]rune(hw["model"].(string))); got != 128 {
		t.Fatalf("model length = %d, want 128", got)
	}
}

// An old agent that sends no hardware must keep heartbeating, not be rejected.
func TestHeartbeatWithoutHardwareStillSucceeds(t *testing.T) {
	if hw := heartbeatHardware(t, domain.HeartbeatPayload{}); hw != nil {
		t.Fatalf("expected no hardware, got %v", hw)
	}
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
func (r *edgeRepoStub) UpdateEdgeHeartbeat(_ context.Context, _ string, meta []byte, _, _, _, _ string) error {
	r.heartbeatMeta = meta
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
func (r *edgeRepoStub) UpdateEdgeName(_ context.Context, _ string, name string) error {
	r.renamed = append(r.renamed, name)
	r.edge.Name = name
	return nil
}
func (r *edgeRepoStub) HasActiveEdgeDeployments(context.Context, string) (bool, error) {
	return r.hasActiveDeployments, nil
}
func (r *edgeRepoStub) HasLiveWorkflow(context.Context, string) (bool, error) {
	return r.hasLiveWorkflow, nil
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

func TestRenameChangesOnlyTheDisplayName(t *testing.T) {
	projectID := "project-1"
	repo := &edgeRepoStub{edge: &domain.Edge{ID: "edge-1", EdgeKey: "factory-edge", Name: "old", ProjectID: &projectID, AccessStatus: domain.EdgeAccessActive}}
	got, err := New(repo).Rename(context.Background(), "factory-edge", "  Line 3 – Curing  ")
	if err != nil {
		t.Fatal(err)
	}
	if got.Name != "Line 3 – Curing" || len(repo.renamed) != 1 || repo.renamed[0] != "Line 3 – Curing" {
		t.Fatalf("name not trimmed/saved: %q %v", got.Name, repo.renamed)
	}
	if got.EdgeKey != "factory-edge" || got.ProjectID == nil || *got.ProjectID != projectID || got.AccessStatus != domain.EdgeAccessActive {
		t.Fatalf("rename must not touch identity, assignment or access: %+v", got)
	}
}

func TestRenameRejectsBadNamesWithoutWriting(t *testing.T) {
	for _, name := range []string{"", "   ", "bad" + string(rune(10)) + "name", "tab" + string(rune(9)) + "name", "x" + string(rune(0)) + "y", strings.Repeat("a", MaxNameLength+1)} {
		repo := &edgeRepoStub{edge: &domain.Edge{ID: "edge-1", EdgeKey: "factory-edge", Name: "old"}}
		if _, err := New(repo).Rename(context.Background(), "factory-edge", name); err != ErrInvalidName {
			t.Fatalf("name %q: expected ErrInvalidName, got %v", name, err)
		}
		if len(repo.renamed) != 0 || repo.edge.Name != "old" {
			t.Fatalf("name %q: a rejected rename must not write", name)
		}
	}
	// Exactly at the limit, counted in characters rather than bytes, is accepted.
	repo := &edgeRepoStub{edge: &domain.Edge{ID: "edge-1", EdgeKey: "factory-edge"}}
	if _, err := New(repo).Rename(context.Background(), "factory-edge", strings.Repeat("ก", MaxNameLength)); err != nil {
		t.Fatalf("100 Thai characters must be accepted: %v", err)
	}
}

// One Edge, one workflow: an Edge with a live workflow cannot be unassigned, moved to another
// project, or deleted. Archiving or deleting the workflow frees it.
func TestEdgeWithLiveWorkflowCannotLeaveItsProject(t *testing.T) {
	projectID := "project-1"
	newRepo := func(bound bool) *edgeRepoStub {
		return &edgeRepoStub{
			edge:            &domain.Edge{ID: "edge-1", EdgeKey: "factory-edge", ProjectID: &projectID},
			hasLiveWorkflow: bound,
		}
	}
	ctx := context.Background()

	if _, err := New(newRepo(true)).UnassignFromProject(ctx, "factory-edge"); err != ErrBoundWorkflow {
		t.Errorf("unassign: expected ErrBoundWorkflow, got %v", err)
	}
	if _, err := New(newRepo(true)).AssignToProject(ctx, "factory-edge", "project-2", "admin-1"); err != ErrBoundWorkflow {
		t.Errorf("move to another project: expected ErrBoundWorkflow, got %v", err)
	}
	if err := New(newRepo(true)).DeleteByKey(ctx, "factory-edge"); err != ErrBoundWorkflow {
		t.Errorf("delete: expected ErrBoundWorkflow, got %v", err)
	}
	// Re-assigning to the SAME project is not a move and stays allowed.
	if _, err := New(newRepo(true)).AssignToProject(ctx, "factory-edge", projectID, "admin-1"); err != nil {
		t.Errorf("same-project assign must stay allowed, got %v", err)
	}
	// No workflow: all three succeed.
	if _, err := New(newRepo(false)).UnassignFromProject(ctx, "factory-edge"); err != nil {
		t.Errorf("unassign without a workflow: %v", err)
	}
}
