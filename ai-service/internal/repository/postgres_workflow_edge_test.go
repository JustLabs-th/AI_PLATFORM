package repository

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"ai-service/internal/domain"
)

// Runs the real workflow/edge SQL against a disposable PostgreSQL database (WORKFLOW_TEST_DSN, for
// example "postgres://postgres:t@localhost:5433/ai_db?sslmode=disable"). Each run owns a fresh schema
// with every migration applied, and drops it afterwards.
func TestPostgresWorkflowEdgeRules(t *testing.T) {
	dsn := os.Getenv("WORKFLOW_TEST_DSN")
	if dsn == "" {
		t.Skip("set WORKFLOW_TEST_DSN to a disposable PostgreSQL database")
	}
	admin, err := sqlx.Connect("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	schema := "wf_edge_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err = admin.Exec(`CREATE SCHEMA ` + schema); err != nil {
		t.Fatal(err)
	}
	defer admin.Exec(`DROP SCHEMA ` + schema + ` CASCADE`)
	sep := "&"
	if !strings.Contains(dsn, "?") {
		sep = "?"
	}
	db, err := sqlx.Connect("postgres", dsn+sep+"search_path="+schema)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	files, _ := filepath.Glob(filepath.Join("..", "..", "migrations", "*.sql"))
	sort.Strings(files)
	for _, file := range files {
		sqlText, readErr := os.ReadFile(file)
		if readErr != nil {
			t.Fatal(readErr)
		}
		if _, execErr := db.Exec(string(sqlText)); execErr != nil {
			t.Fatalf("%s: %v", filepath.Base(file), execErr)
		}
	}

	ctx := context.Background()
	workflows := NewPostgresWorkflowRepo(db)
	edges := NewPostgresEdgeRepo(db)
	user := uuid.NewString()
	project, other := uuid.NewString(), uuid.NewString()
	for i, id := range []string{project, other} {
		if _, err = db.Exec(`INSERT INTO projects (id, project_key, name, created_by) VALUES ($1, $2, 'P', $3)`,
			id, []string{"p1", "p2"}[i], user); err != nil {
			t.Fatal(err)
		}
	}
	newEdge := func(key string) string {
		id := uuid.NewString()
		if _, err := db.Exec(`INSERT INTO edges (id, edge_key, name, api_token_hash, project_id) VALUES ($1, $2, $2, $2, $3)`,
			id, key, project); err != nil {
			t.Fatal(err)
		}
		return id
	}
	edgeA, edgeB := newEdge("a"), newEdge("b")
	create := func(key, edgeID string) (*domain.Workflow, error) {
		w := &domain.Workflow{ProjectID: project, WorkflowKey: key, Name: key, CreatedBy: user}
		if edgeID != "" {
			w.EdgeID = &edgeID
		}
		return w, workflows.CreateWorkflow(ctx, w)
	}

	// One Edge, one workflow.
	wfA, err := create("wf-a", edgeA)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = create("wf-a2", edgeA); !errors.Is(err, ErrEdgeTaken) {
		t.Fatalf("second live workflow on one Edge: want ErrEdgeTaken, got %v", err)
	}
	if _, err = create("wf-a", edgeB); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate workflow_key: want ErrConflict, got %v", err)
	}
	got, err := workflows.GetWorkflowByKey(ctx, project, "wf-a")
	if err != nil || got == nil || got.EdgeID == nil || *got.EdgeID != edgeA {
		t.Fatalf("edge_id must round-trip through the SELECT: %+v %v", got, err)
	}
	if bound, err := edges.HasLiveWorkflow(ctx, edgeA); err != nil || !bound {
		t.Fatalf("HasLiveWorkflow(edgeA) = %v, %v; want true", bound, err)
	}
	if bound, err := edges.HasLiveWorkflow(ctx, edgeB); err != nil || bound {
		t.Fatalf("HasLiveWorkflow(edgeB) = %v, %v; want false", bound, err)
	}

	// Changing or clearing the Edge: one statement with the rewritten draft, locked on updated_at,
	// and it cannot take an Edge another live workflow holds.
	legacy, err := create("legacy", "")
	if err != nil {
		t.Fatal(err)
	}
	draft := []byte(`{"schema_version":2,"nodes":[],"edges":[]}`)
	stale := legacy.UpdatedAt
	if err = workflows.SetWorkflowEdge(ctx, legacy.ID, &edgeA, draft, user, legacy.UpdatedAt); !errors.Is(err, ErrEdgeTaken) {
		t.Fatalf("take a held Edge: want ErrEdgeTaken, got %v", err)
	}
	if err = workflows.SetWorkflowEdge(ctx, legacy.ID, &edgeB, draft, user, legacy.UpdatedAt); err != nil {
		t.Fatalf("take a free Edge: %v", err)
	}
	moved, _ := workflows.GetWorkflowByID(ctx, legacy.ID)
	if moved.EdgeID == nil || *moved.EdgeID != edgeB || string(moved.DraftJSON) != string(draft) && !strings.Contains(string(moved.DraftJSON), `"schema_version"`) {
		t.Fatalf("the Edge and the draft must be stored together: %+v", moved)
	}
	if err = workflows.SetWorkflowEdge(ctx, legacy.ID, nil, draft, user, stale); !errors.Is(err, ErrConflict) {
		t.Fatalf("a draft changed since it was read: want ErrConflict, got %v", err)
	}
	if err = workflows.SetWorkflowEdge(ctx, legacy.ID, nil, draft, user, moved.UpdatedAt); err != nil {
		t.Fatalf("clear the Edge: %v", err)
	}
	if cleared, _ := workflows.GetWorkflowByID(ctx, legacy.ID); cleared.EdgeID != nil {
		t.Fatalf("a cleared Edge must be NULL: %+v", cleared.EdgeID)
	}
	if bound, _ := edges.HasLiveWorkflow(ctx, edgeB); bound {
		t.Fatal("clearing the Edge must free it")
	}

	// Archiving frees the Edge for a new workflow.
	if err = workflows.UpdateWorkflowStatus(ctx, wfA.ID, domain.WorkflowStatusArchived, user); err != nil {
		t.Fatal(err)
	}
	if bound, _ := edges.HasLiveWorkflow(ctx, edgeA); bound {
		t.Fatal("an archived workflow must not hold its Edge")
	}
	if _, err = create("wf-a-new", edgeA); err != nil {
		t.Fatalf("the freed Edge must accept a new workflow: %v", err)
	}

	// Delete: counts and the guarded hard delete.
	version := func(workflowID string) string {
		id := uuid.NewString()
		if _, err := db.Exec(`INSERT INTO workflow_versions (id, workflow_id, version_num, definition_json, definition_sha256, created_by)
			VALUES ($1, $2, 1, '{}', $3, $4)`, id, workflowID, id, user); err != nil {
			t.Fatal(err)
		}
		return id
	}
	deploy := func(versionID, edgeID, status string) {
		if _, err := db.Exec(`INSERT INTO workflow_deployments (project_id, workflow_version_id, edge_id, status, created_by)
			VALUES ($1, $2, $3, $4, $5)`, project, versionID, edgeID, status, user); err != nil {
			t.Fatal(err)
		}
	}
	plain, err := create("plain", "")
	if err != nil {
		t.Fatal(err)
	}
	version(plain.ID)
	if live, total, err := workflows.CountWorkflowDeployments(ctx, plain.ID); err != nil || live != 0 || total != 0 {
		t.Fatalf("never deployed: live=%d total=%d err=%v", live, total, err)
	}
	if deleted, err := workflows.DeleteWorkflowIfUnused(ctx, plain.ID); err != nil || !deleted {
		t.Fatalf("a never-deployed workflow must be deleted with its versions: %v %v", deleted, err)
	}
	if gone, _ := workflows.GetWorkflowByID(ctx, plain.ID); gone != nil {
		t.Fatal("workflow still exists after delete")
	}

	used, err := create("used", "")
	if err != nil {
		t.Fatal(err)
	}
	usedVersion := version(used.ID)
	deploy(usedVersion, edgeB, "removed")
	if live, total, err := workflows.CountWorkflowDeployments(ctx, used.ID); err != nil || live != 0 || total != 1 {
		t.Fatalf("only a removed deployment: live=%d total=%d err=%v", live, total, err)
	}
	if deleted, err := workflows.DeleteWorkflowIfUnused(ctx, used.ID); err != nil || deleted {
		t.Fatalf("a workflow with any deployment row must not be hard-deleted: %v %v", deleted, err)
	}
	if kept, _ := workflows.GetWorkflowByID(ctx, used.ID); kept == nil {
		t.Fatal("the workflow with deployments must survive")
	}
	if _, err = db.Exec(`UPDATE workflow_deployments SET status = 'running' WHERE workflow_version_id = $1`, usedVersion); err != nil {
		t.Fatal(err)
	}
	if live, _, err := workflows.CountWorkflowDeployments(ctx, used.ID); err != nil || live != 1 {
		t.Fatalf("a running deployment is live: live=%d err=%v", live, err)
	}
}
