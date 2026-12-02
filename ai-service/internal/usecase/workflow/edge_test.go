package workflow

import (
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

func TestAssignEdgeIsAOneTimeStep(t *testing.T) {
	ctx := context.Background()

	repo := newFakeRepo()
	repo.assignOK = true
	if err := New(repo).AssignEdge(ctx, "wf", "edge-1", "u"); err != nil {
		t.Fatalf("first assignment: %v", err)
	}

	repo = newFakeRepo() // assignOK false: the workflow already has an Edge
	if err := New(repo).AssignEdge(ctx, "wf", "edge-2", "u"); !errors.Is(err, ErrEdgeAlreadySet) {
		t.Fatalf("second assignment: want ErrEdgeAlreadySet, got %v", err)
	}

	repo = newFakeRepo()
	repo.assignErr = repository.ErrEdgeTaken
	if err := New(repo).AssignEdge(ctx, "wf", "edge-1", "u"); !errors.Is(err, ErrEdgeTaken) {
		t.Fatalf("taken Edge: want ErrEdgeTaken, got %v", err)
	}

	if err := New(newFakeRepo()).AssignEdge(ctx, "wf", "", "u"); !errors.Is(err, ErrEdgeRequired) {
		t.Fatalf("empty edge: want ErrEdgeRequired, got %v", err)
	}
}
