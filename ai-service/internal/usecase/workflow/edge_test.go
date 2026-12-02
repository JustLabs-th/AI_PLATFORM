package workflow

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"context"
	"errors"
	"testing"
)

func TestCreateWorkflowRequiresAnEdgeAndRecordsIt(t *testing.T) {
	repo := newFakeRepo()
	uc := New(repo)

	if _, err := uc.CreateWorkflow(context.Background(), CreateWorkflowParams{ProjectID: "p", WorkflowKey: "k", Name: "n"}); !errors.Is(err, ErrEdgeRequired) {
		t.Fatalf("no edge: want ErrEdgeRequired, got %v", err)
	}
	if repo.created != nil {
		t.Fatal("a workflow without an Edge must not be written")
	}

	w, err := uc.CreateWorkflow(context.Background(), CreateWorkflowParams{ProjectID: "p", WorkflowKey: "k", Name: "n", EdgeID: "edge-1"})
	if err != nil {
		t.Fatal(err)
	}
	if w.EdgeID == nil || *w.EdgeID != "edge-1" || repo.created == nil || *repo.created.EdgeID != "edge-1" {
		t.Fatalf("the Edge was not recorded: %+v", w)
	}
}

func TestCreateWorkflowReportsATakenEdge(t *testing.T) {
	repo := newFakeRepo()
	repo.createErr = repository.ErrEdgeTaken
	_, err := New(repo).CreateWorkflow(context.Background(), CreateWorkflowParams{ProjectID: "p", WorkflowKey: "k", Name: "n", EdgeID: "edge-1"})
	if !errors.Is(err, ErrEdgeTaken) {
		t.Fatalf("want ErrEdgeTaken, got %v", err)
	}
}

func TestSetEdgeMovesOrClearsTheEdge(t *testing.T) {
	ctx := context.Background()
	wf := &domain.Workflow{ID: "wf"}

	repo := newFakeRepo()
	if err := New(repo).SetEdge(ctx, wf, "edge-2", []byte(`{"nodes":[]}`), "u"); err != nil {
		t.Fatalf("move: %v", err)
	}
	if repo.setEdgeID == nil || *repo.setEdgeID != "edge-2" || string(repo.setEdgeDraft) != `{"nodes":[]}` {
		t.Fatalf("the new Edge and the rewritten draft must be stored together: %v %s", repo.setEdgeID, repo.setEdgeDraft)
	}

	repo = newFakeRepo()
	if err := New(repo).SetEdge(ctx, wf, "", []byte(`{}`), "u"); err != nil {
		t.Fatalf("clear: %v", err)
	}
	if repo.setEdgeCalls != 1 || repo.setEdgeID != nil {
		t.Fatalf("an empty edge id clears the Edge (nil): calls=%d id=%v", repo.setEdgeCalls, repo.setEdgeID)
	}
}

func TestSetEdgeIsRefusedWhileADeploymentIsLive(t *testing.T) {
	repo := newFakeRepo()
	repo.liveDeployments = 1
	err := New(repo).SetEdge(context.Background(), &domain.Workflow{ID: "wf"}, "edge-2", []byte(`{}`), "u")
	if !errors.Is(err, ErrHasLiveDeployments) {
		t.Fatalf("want ErrHasLiveDeployments, got %v", err)
	}
	if repo.setEdgeCalls != 0 {
		t.Fatal("nothing may be written while a deployment is live")
	}
}

func TestSetEdgeReportsATakenEdgeAndAChangedDraft(t *testing.T) {
	for name, want := range map[string]error{"taken": ErrEdgeTaken, "changed": ErrConflict} {
		repo := newFakeRepo()
		repo.setEdgeErr = want
		err := New(repo).SetEdge(context.Background(), &domain.Workflow{ID: "wf"}, "edge-2", []byte(`{}`), "u")
		if !errors.Is(err, want) {
			t.Errorf("%s: want %v, got %v", name, want, err)
		}
	}
}
