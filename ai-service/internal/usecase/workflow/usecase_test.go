package workflow

import (
	"ai-service/internal/domain"
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"
)

// fakeRepo implements repository.WorkflowRepository. Only the Deployment and
// WorkflowVersion methods exercised by these tests have real behavior; every
// other method is a harmless no-op/zero-value stub.
type fakeRepo struct {
	mu          sync.Mutex
	deployments map[string]*domain.WorkflowDeployment
	versions    map[string]*domain.WorkflowVersion

	// Workflow delete: counts the fake reports, whether a hard delete succeeds, and what was done.
	liveDeployments, totalDeployments int
	deleteSucceeds                    bool
	deleteCalls                       int
	statusSet                         string

	// Workflow Edge: what SetWorkflowEdge was given and returns, and the workflow CreateWorkflow received.
	setEdgeErr   error
	setEdgeID    *string
	setEdgeDraft []byte
	setEdgeCalls int
	createErr    error
	created      *domain.Workflow
}

func newFakeRepo() *fakeRepo {
	return &fakeRepo{
		deployments: map[string]*domain.WorkflowDeployment{},
		versions:    map[string]*domain.WorkflowVersion{},
	}
}

func (r *fakeRepo) CreateWorkflow(ctx context.Context, w *domain.Workflow) error {
	r.created = w
	return r.createErr
}
func (r *fakeRepo) GetWorkflowByKey(ctx context.Context, projectID, workflowKey string) (*domain.Workflow, error) {
	return nil, nil
}
func (r *fakeRepo) GetWorkflowByID(ctx context.Context, id string) (*domain.Workflow, error) {
	return nil, nil
}
func (r *fakeRepo) ListWorkflows(ctx context.Context, projectID string) ([]domain.Workflow, error) {
	return nil, nil
}
func (r *fakeRepo) SaveDraft(ctx context.Context, id string, draftJSON []byte, updatedBy string, expectedUpdatedAt time.Time) (time.Time, error) {
	return time.Time{}, nil
}
func (r *fakeRepo) UpdateWorkflowStatus(ctx context.Context, id, status, updatedBy string) error {
	r.statusSet = status
	return nil
}
func (r *fakeRepo) SetWorkflowEdge(ctx context.Context, id string, edgeID *string, draftJSON []byte, updatedBy string, expectedUpdatedAt time.Time) error {
	r.setEdgeCalls++
	r.setEdgeID, r.setEdgeDraft = edgeID, draftJSON
	return r.setEdgeErr
}
func (r *fakeRepo) CountWorkflowDeployments(ctx context.Context, workflowID string) (int, int, error) {
	return r.liveDeployments, r.totalDeployments, nil
}
func (r *fakeRepo) DeleteWorkflowIfUnused(ctx context.Context, id string) (bool, error) {
	r.deleteCalls++
	return r.deleteSucceeds, nil
}
func (r *fakeRepo) CreateWorkflowVersion(ctx context.Context, v *domain.WorkflowVersion) error {
	return nil
}
func (r *fakeRepo) GetWorkflowVersion(ctx context.Context, workflowID string, versionNum int) (*domain.WorkflowVersion, error) {
	return nil, nil
}
func (r *fakeRepo) GetWorkflowVersionByID(ctx context.Context, id string) (*domain.WorkflowVersion, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.versions[id], nil
}
func (r *fakeRepo) ListWorkflowVersions(ctx context.Context, workflowID string) ([]domain.WorkflowVersion, error) {
	return nil, nil
}
func (r *fakeRepo) GetLatestVersionNum(ctx context.Context, workflowID string) (int, error) {
	return 0, nil
}
func (r *fakeRepo) CreateSession(ctx context.Context, s *domain.WorkflowRuntimeSession) error {
	return nil
}
func (r *fakeRepo) GetSession(ctx context.Context, id string) (*domain.WorkflowRuntimeSession, error) {
	return nil, nil
}
func (r *fakeRepo) UpdateSessionStatus(ctx context.Context, id, status string, runtimeID *string, lastError *string) error {
	return nil
}
func (r *fakeRepo) StopSession(ctx context.Context, id string) error { return nil }
func (r *fakeRepo) CreateExecution(ctx context.Context, e *domain.WorkflowExecution) error {
	return nil
}
func (r *fakeRepo) GetExecution(ctx context.Context, id string) (*domain.WorkflowExecution, error) {
	return nil, nil
}
func (r *fakeRepo) UpdateExecution(ctx context.Context, id, status string, durationMs *int64, resultJSON []byte, errMsg *string) error {
	return nil
}
func (r *fakeRepo) InsertLog(ctx context.Context, l *domain.WorkflowExecutionLog) error { return nil }
func (r *fakeRepo) ListLogs(ctx context.Context, executionID string) ([]domain.WorkflowExecutionLog, error) {
	return nil, nil
}

func (r *fakeRepo) CreateDeployment(ctx context.Context, d *domain.WorkflowDeployment) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if d.ID == "" {
		d.ID = randID()
	}
	d.Status = domain.DeployStatusPending
	d.UpdatedAt = time.Now()
	cp := *d
	r.deployments[d.ID] = &cp
	return nil
}
func (r *fakeRepo) GetDeployment(ctx context.Context, id string) (*domain.WorkflowDeployment, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	d, ok := r.deployments[id]
	if !ok {
		return nil, nil
	}
	cp := *d
	return &cp, nil
}
func (r *fakeRepo) GetDeploymentSecretBindings(ctx context.Context, id string) (*domain.WorkflowDeployment, error) {
	return r.GetDeployment(ctx, id)
}
func (r *fakeRepo) ListDeployments(ctx context.Context, projectID string) ([]domain.WorkflowDeployment, error) {
	return nil, nil
}
func (r *fakeRepo) ListDeploymentsByEdge(ctx context.Context, edgeID string) ([]domain.WorkflowDeployment, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []domain.WorkflowDeployment
	for _, d := range r.deployments {
		if d.EdgeID == edgeID && d.Status != domain.DeployStatusRemoved {
			out = append(out, *d)
		}
	}
	return out, nil
}
func (r *fakeRepo) UpdateDeploymentStatus(ctx context.Context, id, status string, revision *int, deployedAt *time.Time, lastError *string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	d, ok := r.deployments[id]
	if !ok {
		return nil
	}
	d.Status = status
	d.UpdatedAt = time.Now()
	return nil
}
func (r *fakeRepo) BumpDesiredRevision(ctx context.Context, id string) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	d, ok := r.deployments[id]
	if !ok {
		return 0, nil
	}
	d.DesiredRevision++
	d.UpdatedAt = time.Now()
	return d.DesiredRevision, nil
}
func (r *fakeRepo) RemoveDeployment(ctx context.Context, id string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if d, ok := r.deployments[id]; ok {
		d.Status = domain.DeployStatusRemovePending
		d.UpdatedAt = time.Now()
	}
	return nil
}
func (r *fakeRepo) ReportDeploymentProgress(ctx context.Context, id, status string, progress int, message, errMsg string, deployedRevision *int) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if d, ok := r.deployments[id]; ok {
		d.Status = status
		if deployedRevision != nil {
			d.DeployedRevision = *deployedRevision
		}
		d.UpdatedAt = time.Now()
	}
	return nil
}

// ListDeploymentIDsByEdgeAndRuntime's fake treats runtimeID as if it were
// directly the version's RuntimeHash (the fake has no workflow_runtimes
// table to translate a runtime row ID into a hash) — good enough to test
// the usecase-layer fan-out logic; the real join is exercised live.
func (r *fakeRepo) ListDeploymentIDsByEdgeAndRuntime(ctx context.Context, edgeID, runtimeID string) ([]string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var ids []string
	for _, d := range r.deployments {
		if d.EdgeID != edgeID || d.Status == "removed" {
			continue
		}
		v, ok := r.versions[d.WorkflowVersionID]
		if !ok || v.RuntimeHash == nil || *v.RuntimeHash != runtimeID {
			continue
		}
		ids = append(ids, d.ID)
	}
	return ids, nil
}

func (r *fakeRepo) GetOrCreateRuntime(ctx context.Context, runtimeHash, pythonVersion, platform string, lockJSON []byte) (*domain.WorkflowRuntime, error) {
	return nil, nil
}
func (r *fakeRepo) GetRuntimeByID(ctx context.Context, id string) (*domain.WorkflowRuntime, error) {
	return nil, nil
}
func (r *fakeRepo) CreateInstallation(ctx context.Context, inst *domain.WorkflowRuntimeInstallation) error {
	return nil
}
func (r *fakeRepo) GetInstallation(ctx context.Context, id string) (*domain.WorkflowRuntimeInstallation, error) {
	return nil, nil
}
func (r *fakeRepo) GetInstallationByRuntimeEdge(ctx context.Context, runtimeID, edgeID string) (*domain.WorkflowRuntimeInstallation, error) {
	return nil, nil
}
func (r *fakeRepo) UpdateInstallationProgress(ctx context.Context, id, status string, progress int, message, errMsg string) error {
	return nil
}
func (r *fakeRepo) ClaimNextInstallation(ctx context.Context, edgeID string) (*domain.WorkflowRuntimeInstallation, error) {
	return nil, nil
}

var idCounter int

func randID() string {
	idCounter++
	return "dep-" + time.Now().Format("150405.000000") + "-" + string(rune('a'+idCounter%26))
}

// fakeHub is a minimal in-memory deploymentHub for tests — same shape as
// hub.DeploymentHub but package-local so tests don't need the hub package.
type fakeHub struct {
	mu   sync.Mutex
	subs map[string][]chan struct{}
}

func newFakeHub() *fakeHub { return &fakeHub{subs: map[string][]chan struct{}{}} }

func (h *fakeHub) Subscribe(edgeID string) chan struct{} {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	h.subs[edgeID] = append(h.subs[edgeID], ch)
	h.mu.Unlock()
	return ch
}
func (h *fakeHub) Unsubscribe(edgeID string, ch chan struct{}) {
	h.mu.Lock()
	list := h.subs[edgeID]
	for i, c := range list {
		if c == ch {
			h.subs[edgeID] = append(list[:i], list[i+1:]...)
			break
		}
	}
	h.mu.Unlock()
}
func (h *fakeHub) Notify(edgeID string) {
	h.mu.Lock()
	list := append([]chan struct{}{}, h.subs[edgeID]...)
	h.mu.Unlock()
	for _, ch := range list {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func TestListDeploymentsByEdge_ExcludesRemoved(t *testing.T) {
	repo := newFakeRepo()
	uc := New(repo)
	uc.SetDeploymentHub(newFakeHub())

	d1 := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v1"}
	d2 := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v2"}
	_ = repo.CreateDeployment(context.Background(), d1)
	_ = repo.CreateDeployment(context.Background(), d2)
	_ = repo.RemoveDeployment(context.Background(), d2.ID)
	_ = repo.UpdateDeploymentStatus(context.Background(), d2.ID, domain.DeployStatusRemoved, nil, nil, nil)

	got, err := uc.ListDesiredForEdge(context.Background(), "edge-1")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(got) != 1 || got[0].ID != d1.ID {
		t.Fatalf("expected only the non-removed deployment, got %+v", got)
	}
}

// A deployment already present before the very first poll (empty `since`)
// must be visible immediately — an empty cursor never matches a non-empty
// fingerprint, so this doesn't need to wait for a notify at all.
func TestLongPollDeploymentsForEdge_ReturnsPreExistingStateImmediately(t *testing.T) {
	repo := newFakeRepo()
	h := newFakeHub()
	uc := New(repo)
	uc.SetDeploymentHub(h)

	d := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v1"}
	_ = repo.CreateDeployment(context.Background(), d)

	start := time.Now()
	got, cursor, err := uc.LongPollDeploymentsForEdge(context.Background(), "edge-1", "")
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if elapsed > 500*time.Millisecond {
		t.Fatalf("expected an instant return for a first-ever (empty since) poll, took %v", elapsed)
	}
	if len(got) != 1 || got[0].ID != d.ID {
		t.Fatalf("expected the pre-existing deployment in the snapshot, got %+v", got)
	}
	if cursor == "" {
		t.Fatal("expected a non-empty cursor for a non-empty snapshot")
	}
}

// The core regression this design fixes: once the caller has seen the
// current cursor, a second poll with the SAME cursor must NOT return
// instantly just because the list is non-empty — that would hot-loop for
// any edge with a long-running deployment. It must block until something
// actually changes (here, via hub.Notify).
func TestLongPollDeploymentsForEdge_BlocksOnUnchangedCursorThenWakesOnChange(t *testing.T) {
	repo := newFakeRepo()
	h := newFakeHub()
	uc := New(repo)
	uc.SetDeploymentHub(h)

	d := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v1"}
	_ = repo.CreateDeployment(context.Background(), d)

	_, cursor, err := uc.LongPollDeploymentsForEdge(context.Background(), "edge-1", "")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	go func() {
		time.Sleep(80 * time.Millisecond)
		_ = repo.UpdateDeploymentStatus(context.Background(), d.ID, domain.DeployStatusRunning, nil, nil, nil)
		h.Notify("edge-1")
	}()

	start := time.Now()
	got, newCursor, err := uc.LongPollDeploymentsForEdge(context.Background(), "edge-1", cursor)
	elapsed := time.Since(start)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if elapsed < 60*time.Millisecond {
		t.Fatalf("expected the poll to actually block until notified, returned after only %v", elapsed)
	}
	if elapsed > 2*time.Second {
		t.Fatalf("expected a fast wake on change, took %v", elapsed)
	}
	if len(got) != 1 || got[0].Status != domain.DeployStatusRunning {
		t.Fatalf("expected updated status in snapshot, got %+v", got)
	}
	if newCursor == cursor {
		t.Fatal("expected the cursor to change along with the status")
	}
}

func TestLongPollDeploymentsForEdge_TimesOutStillUnchanged(t *testing.T) {
	repo := newFakeRepo()
	h := newFakeHub()
	uc := New(repo)
	uc.SetDeploymentHub(h)

	d := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v1"}
	_ = repo.CreateDeployment(context.Background(), d)
	_, cursor, _ := uc.LongPollDeploymentsForEdge(context.Background(), "edge-1", "")

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	got, newCursor, err := uc.LongPollDeploymentsForEdge(ctx, "edge-1", cursor)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(got) != 1 || got[0].ID != d.ID {
		t.Fatalf("expected the unchanged snapshot back on ctx timeout, got %+v", got)
	}
	if newCursor != cursor {
		t.Fatal("expected the cursor to stay the same when nothing changed")
	}
}

func TestLongPollDeploymentsForEdge_ConcurrentNotifyAndSubscribe(t *testing.T) {
	repo := newFakeRepo()
	h := newFakeHub()
	uc := New(repo)
	uc.SetDeploymentHub(h)

	d := &domain.WorkflowDeployment{EdgeID: "edge-race", WorkflowVersionID: "v1"}
	_ = repo.CreateDeployment(context.Background(), d)
	_, cursor, _ := uc.LongPollDeploymentsForEdge(context.Background(), "edge-race", "")

	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
			defer cancel()
			_, _, _ = uc.LongPollDeploymentsForEdge(ctx, "edge-race", cursor)
		}(i)
	}
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			h.Notify("edge-race")
		}()
	}
	wg.Wait()
}

func TestReportDeploymentProgress_DeployedRevisionOnlyUpdatedWhenNonNil(t *testing.T) {
	repo := newFakeRepo()
	uc := New(repo)

	d := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v1", DesiredRevision: 3}
	_ = repo.CreateDeployment(context.Background(), d)

	// A "deploying" report (nil revision) must not touch deployed_revision.
	if err := uc.ReportDeploymentProgress(context.Background(), d.ID, "deploying", 10, "preparing", "", nil); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	got, _ := repo.GetDeployment(context.Background(), d.ID)
	if got.DeployedRevision != 0 {
		t.Fatalf("expected deployed_revision to stay 0 on a nil-revision report, got %d", got.DeployedRevision)
	}

	// A "running" report with a revision must update deployed_revision.
	rev := 3
	if err := uc.ReportDeploymentProgress(context.Background(), d.ID, "running", 100, "", "", &rev); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	got, _ = repo.GetDeployment(context.Background(), d.ID)
	if got.DeployedRevision != 3 {
		t.Fatalf("expected deployed_revision to become 3, got %d", got.DeployedRevision)
	}
	if got.Status != "running" {
		t.Fatalf("expected status running, got %q", got.Status)
	}
}

func TestListDeploymentIDsByEdgeAndRuntime(t *testing.T) {
	repo := newFakeRepo()
	uc := New(repo)
	hashA := "sha256:aaaa"
	hashB := "sha256:bbbb"
	repo.versions["v-a1"] = &domain.WorkflowVersion{ID: "v-a1", RuntimeHash: &hashA}
	repo.versions["v-a2"] = &domain.WorkflowVersion{ID: "v-a2", RuntimeHash: &hashA}
	repo.versions["v-b"] = &domain.WorkflowVersion{ID: "v-b", RuntimeHash: &hashB}

	// Two deployments on edge-1 share runtime hashA (same shared install).
	d1 := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v-a1"}
	d2 := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v-a2"}
	// A deployment with a different runtime hash on the same edge must not match.
	d3 := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v-b"}
	// A deployment with the same runtime hash but a different edge must not match.
	d4 := &domain.WorkflowDeployment{EdgeID: "edge-2", WorkflowVersionID: "v-a1"}
	for _, d := range []*domain.WorkflowDeployment{d1, d2, d3, d4} {
		if err := repo.CreateDeployment(context.Background(), d); err != nil {
			t.Fatalf("seed deployment: %v", err)
		}
	}

	ids, err := uc.ListDeploymentIDsByEdgeAndRuntime(context.Background(), "edge-1", hashA)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	got := map[string]bool{}
	for _, id := range ids {
		got[id] = true
	}
	if len(got) != 2 || !got[d1.ID] || !got[d2.ID] {
		t.Fatalf("expected exactly {%s, %s}, got %v", d1.ID, d2.ID, ids)
	}
	if got[d3.ID] || got[d4.ID] {
		t.Fatalf("expected d3/d4 excluded, got %v", ids)
	}
}

func TestGetWorkflowVersionForEdge_RequiresActiveDeployment(t *testing.T) {
	repo := newFakeRepo()
	uc := New(repo)
	repo.versions["v-secret"] = &domain.WorkflowVersion{ID: "v-secret", DefinitionJSON: json.RawMessage(`{}`)}

	// No deployment linking edge-1 to v-secret yet — must be rejected.
	if _, err := uc.GetWorkflowVersionForEdge(context.Background(), "v-secret", "edge-1"); err != ErrNotFound {
		t.Fatalf("expected ErrNotFound for an unbound version, got %v", err)
	}

	d := &domain.WorkflowDeployment{EdgeID: "edge-1", WorkflowVersionID: "v-secret"}
	_ = repo.CreateDeployment(context.Background(), d)

	v, err := uc.GetWorkflowVersionForEdge(context.Background(), "v-secret", "edge-1")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if v == nil || v.ID != "v-secret" {
		t.Fatalf("expected the bound version to be returned, got %+v", v)
	}

	// A different edge with no deployment for this version must still be rejected.
	if _, err := uc.GetWorkflowVersionForEdge(context.Background(), "v-secret", "edge-2"); err != ErrNotFound {
		t.Fatalf("expected ErrNotFound for a different edge, got %v", err)
	}
}
