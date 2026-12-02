// Package workflow implements the Python Tool Workflow usecase.
package workflow

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

var (
	ErrNotFound = errors.New("not found")
	ErrConflict = repository.ErrConflict

	// One Edge, one workflow.
	ErrEdgeRequired = errors.New("edge_id is required")
	ErrEdgeTaken    = repository.ErrEdgeTaken
)

type UseCase struct {
	repo    repository.WorkflowRepository
	hub     deploymentHub
	secrets SecretSealer
	now     func() time.Time
}

// deploymentHub is the minimal interface this usecase depends on (satisfied
// by *hub.DeploymentHub); kept local so the usecase stays testable without a
// real hub and avoids a usecase->hub import-direction concern.
type deploymentHub interface {
	Subscribe(edgeID string) chan struct{}
	Unsubscribe(edgeID string, ch chan struct{})
	Notify(edgeID string)
}

func New(repo repository.WorkflowRepository) *UseCase {
	return &UseCase{repo: repo, now: time.Now}
}

// SetDeploymentHub wires the wake-signal hub used by LongPollDeploymentsForEdge.
// Optional: nil-safe no-op wherever h is unset (e.g. code paths/tests that
// never call the Edge long-poll).
func (uc *UseCase) SetDeploymentHub(h deploymentHub) {
	uc.hub = h
}

func (uc *UseCase) notifyDeploymentEdge(edgeID string) {
	if uc.hub != nil && edgeID != "" {
		uc.hub.Notify(edgeID)
	}
}

// ── Workflows ──────────────────────────────────────────────────────────────────

type CreateWorkflowParams struct {
	ProjectID   string
	WorkflowKey string
	Name        string
	Description string
	CreatedBy   string
	// EdgeID is the Edge this workflow runs on. Required: one Edge, one workflow.
	EdgeID string
}

func (uc *UseCase) CreateWorkflow(ctx context.Context, p CreateWorkflowParams) (*domain.Workflow, error) {
	if p.EdgeID == "" {
		return nil, ErrEdgeRequired
	}
	edgeID := p.EdgeID
	w := &domain.Workflow{
		EdgeID:      &edgeID,
		ProjectID:   p.ProjectID,
		WorkflowKey: p.WorkflowKey,
		Name:        p.Name,
		Description: p.Description,
		CreatedBy:   p.CreatedBy,
		UpdatedBy:   p.CreatedBy,
	}
	if err := uc.repo.CreateWorkflow(ctx, w); err != nil {
		return nil, err
	}
	return w, nil
}

// SetEdge moves a workflow to another Edge, or clears its Edge (edgeID ""), storing the draft the
// caller already rewrote for it (see the handler's retargetCameraEdge). Refused while any of the
// workflow's deployments is not removed: the Edge is not changed under a running deployment.
func (uc *UseCase) SetEdge(ctx context.Context, w *domain.Workflow, edgeID string, draftJSON []byte, updatedBy string) error {
	live, _, err := uc.repo.CountWorkflowDeployments(ctx, w.ID)
	if err != nil {
		return err
	}
	if live > 0 {
		return ErrHasLiveDeployments
	}
	var edge *string
	if edgeID != "" {
		edge = &edgeID
	}
	return uc.repo.SetWorkflowEdge(ctx, w.ID, edge, draftJSON, updatedBy, w.UpdatedAt)
}

func (uc *UseCase) GetWorkflowByKey(ctx context.Context, projectID, workflowKey string) (*domain.Workflow, error) {
	w, err := uc.repo.GetWorkflowByKey(ctx, projectID, workflowKey)
	if err != nil {
		return nil, err
	}
	if w == nil {
		return nil, ErrNotFound
	}
	return w, nil
}

func (uc *UseCase) GetWorkflowByID(ctx context.Context, id string) (*domain.Workflow, error) {
	w, err := uc.repo.GetWorkflowByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if w == nil {
		return nil, ErrNotFound
	}
	return w, nil
}

func (uc *UseCase) ListWorkflows(ctx context.Context, projectID string) ([]domain.Workflow, error) {
	return uc.repo.ListWorkflows(ctx, projectID)
}

func (uc *UseCase) SaveDraft(ctx context.Context, id string, draftJSON []byte, updatedBy string, expectedUpdatedAt time.Time) (time.Time, error) {
	return uc.repo.SaveDraft(ctx, id, draftJSON, updatedBy, expectedUpdatedAt)
}

// ErrHasLiveDeployments blocks deleting a workflow while any of its deployments is not removed.
var ErrHasLiveDeployments = errors.New("workflow still has deployments that are not removed")

// DeleteOutcome says what DeleteWorkflow actually did.
type DeleteOutcome string

const (
	// OutcomeDeleted: the workflow and its versions are gone.
	OutcomeDeleted DeleteOutcome = "deleted"
	// OutcomeArchived: it was deployed before, so its versions, deployments and Events are
	// kept (they reference each other) and it is only hidden from the list.
	OutcomeArchived DeleteOutcome = "archived"
)

// DeleteWorkflow removes a workflow that was never deployed, and archives one that was.
// A workflow with a deployment that is not yet removed is refused: remove it from its Edge first.
func (uc *UseCase) DeleteWorkflow(ctx context.Context, id, updatedBy string) (DeleteOutcome, error) {
	live, total, err := uc.repo.CountWorkflowDeployments(ctx, id)
	if err != nil {
		return "", err
	}
	if live > 0 {
		return "", ErrHasLiveDeployments
	}
	if total == 0 {
		deleted, err := uc.repo.DeleteWorkflowIfUnused(ctx, id)
		if err != nil {
			return "", err
		}
		if deleted {
			return OutcomeDeleted, nil
		}
		// A deployment appeared after the count; fall through to keep the history.
	}
	if err := uc.repo.UpdateWorkflowStatus(ctx, id, domain.WorkflowStatusArchived, updatedBy); err != nil {
		return "", err
	}
	return OutcomeArchived, nil
}

// ── Versions ───────────────────────────────────────────────────────────────────

type PublishVersionParams struct {
	WorkflowID      string
	DefinitionJSON  []byte
	ChangeNote      string
	CreatedBy       string
	RuntimeLockJSON []byte
	RuntimeHash     string
}

// PublishVersion validates the definition, computes its SHA-256, assigns the
// next version number, and inserts an immutable WorkflowVersion row.
func (uc *UseCase) PublishVersion(ctx context.Context, p PublishVersionParams) (*domain.WorkflowVersion, error) {
	// Normalize JSON to canonical form before hashing so whitespace changes
	// don't produce a different hash for the same logical definition.
	var raw any
	if err := json.Unmarshal(p.DefinitionJSON, &raw); err != nil {
		return nil, fmt.Errorf("invalid definition JSON: %w", err)
	}
	normalized, err := json.Marshal(raw)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(normalized)
	sha := fmt.Sprintf("%x", sum)

	nextNum, err := uc.repo.GetLatestVersionNum(ctx, p.WorkflowID)
	if err != nil {
		return nil, err
	}

	v := &domain.WorkflowVersion{
		WorkflowID:     p.WorkflowID,
		VersionNum:     nextNum + 1,
		DefinitionJSON: json.RawMessage(normalized),
		ChangeNote:     p.ChangeNote,
		DefinitionSHA:  sha,
		CreatedBy:      p.CreatedBy,
	}
	if len(p.RuntimeLockJSON) > 0 {
		v.RuntimeLockJSON = json.RawMessage(p.RuntimeLockJSON)
		if p.RuntimeHash != "" {
			v.RuntimeHash = &p.RuntimeHash
		}
		v.RuntimeStatus = "pending"
	}
	if err := uc.repo.CreateWorkflowVersion(ctx, v); err != nil {
		return nil, err
	}
	// Mark the workflow active on first publish.
	_ = uc.repo.UpdateWorkflowStatus(ctx, p.WorkflowID, domain.WorkflowStatusActive, p.CreatedBy)

	// Ensure a workflow_runtimes record exists for this lock so edges can install it.
	if len(p.RuntimeLockJSON) > 0 && p.RuntimeHash != "" {
		var lock domain.RuntimeLock
		if json.Unmarshal(p.RuntimeLockJSON, &lock) == nil {
			_, _ = uc.repo.GetOrCreateRuntime(ctx, p.RuntimeHash, lock.PythonVersion, "linux/amd64", p.RuntimeLockJSON)
		}
	}
	return v, nil
}

// ── Runtimes ───────────────────────────────────────────────────────────────────

func (uc *UseCase) GetOrCreateRuntime(ctx context.Context, runtimeHash, pythonVersion, platform string, lockJSON []byte) (*domain.WorkflowRuntime, error) {
	return uc.repo.GetOrCreateRuntime(ctx, runtimeHash, pythonVersion, platform, lockJSON)
}

func (uc *UseCase) GetRuntimeByID(ctx context.Context, id string) (*domain.WorkflowRuntime, error) {
	rt, err := uc.repo.GetRuntimeByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if rt == nil {
		return nil, ErrNotFound
	}
	return rt, nil
}

// ── Installations ──────────────────────────────────────────────────────────────

// InstallRuntime creates (or resets) an installation task for the given runtime on an edge.
func (uc *UseCase) InstallRuntime(ctx context.Context, runtimeID, edgeID string) (*domain.WorkflowRuntimeInstallation, error) {
	inst := &domain.WorkflowRuntimeInstallation{
		RuntimeID: runtimeID,
		EdgeID:    edgeID,
	}
	if err := uc.repo.CreateInstallation(ctx, inst); err != nil {
		return nil, err
	}
	return inst, nil
}

func (uc *UseCase) GetInstallation(ctx context.Context, id string) (*domain.WorkflowRuntimeInstallation, error) {
	inst, err := uc.repo.GetInstallation(ctx, id)
	if err != nil {
		return nil, err
	}
	if inst == nil {
		return nil, ErrNotFound
	}
	return inst, nil
}

// RetryInstallation resets a failed installation back to queued.
func (uc *UseCase) RetryInstallation(ctx context.Context, id string) error {
	inst, err := uc.repo.GetInstallation(ctx, id)
	if err != nil {
		return err
	}
	if inst == nil {
		return ErrNotFound
	}
	if inst.Status != domain.InstallStatusFailed {
		return fmt.Errorf("installation is not in failed state (current: %s)", inst.Status)
	}
	return uc.repo.UpdateInstallationProgress(ctx, id, domain.InstallStatusQueued, 0, "", "")
}

// ClaimNextInstallation atomically picks the oldest queued job for an edge.
func (uc *UseCase) ClaimNextInstallation(ctx context.Context, edgeID string) (*domain.WorkflowRuntimeInstallation, error) {
	return uc.repo.ClaimNextInstallation(ctx, edgeID)
}

// EdgeUpdateInstallProgress updates installation status/progress from an edge callback.
func (uc *UseCase) EdgeUpdateInstallProgress(ctx context.Context, id, status string, progress int, message, errMsg string) error {
	return uc.repo.UpdateInstallationProgress(ctx, id, status, progress, message, errMsg)
}

// ListDeploymentIDsByEdgeAndRuntime finds every deployment waiting on a
// shared runtime install, so its progress can be fanned out to each of them.
func (uc *UseCase) ListDeploymentIDsByEdgeAndRuntime(ctx context.Context, edgeID, runtimeID string) ([]string, error) {
	return uc.repo.ListDeploymentIDsByEdgeAndRuntime(ctx, edgeID, runtimeID)
}

func (uc *UseCase) GetWorkflowVersion(ctx context.Context, workflowID string, versionNum int) (*domain.WorkflowVersion, error) {
	v, err := uc.repo.GetWorkflowVersion(ctx, workflowID, versionNum)
	if err != nil {
		return nil, err
	}
	if v == nil {
		return nil, ErrNotFound
	}
	return v, nil
}

func (uc *UseCase) GetWorkflowVersionByID(ctx context.Context, id string) (*domain.WorkflowVersion, error) {
	v, err := uc.repo.GetWorkflowVersionByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if v == nil {
		return nil, ErrNotFound
	}
	return v, nil
}

func (uc *UseCase) ListWorkflowVersions(ctx context.Context, workflowID string) ([]domain.WorkflowVersion, error) {
	return uc.repo.ListWorkflowVersions(ctx, workflowID)
}

// ── Sessions ───────────────────────────────────────────────────────────────────

func (uc *UseCase) CreateSession(ctx context.Context, workflowID, userID string, definitionJSON []byte) (*domain.WorkflowRuntimeSession, error) {
	s := &domain.WorkflowRuntimeSession{
		WorkflowID:     workflowID,
		UserID:         userID,
		DefinitionJSON: append([]byte(nil), definitionJSON...),
	}
	if err := uc.repo.CreateSession(ctx, s); err != nil {
		return nil, err
	}
	return s, nil
}

func (uc *UseCase) GetSession(ctx context.Context, id string) (*domain.WorkflowRuntimeSession, error) {
	s, err := uc.repo.GetSession(ctx, id)
	if err != nil {
		return nil, err
	}
	if s == nil {
		return nil, ErrNotFound
	}
	return s, nil
}

func (uc *UseCase) UpdateSessionStatus(ctx context.Context, id, status string, runtimeID *string, lastError *string) error {
	return uc.repo.UpdateSessionStatus(ctx, id, status, runtimeID, lastError)
}

func (uc *UseCase) StopSession(ctx context.Context, id string) error {
	return uc.repo.StopSession(ctx, id)
}

// ── Executions ─────────────────────────────────────────────────────────────────

type CreateExecutionParams struct {
	SessionID         *string
	WorkflowID        string
	WorkflowVersionID *string
	ExecutionType     string
	BlockID           *string
	StartedBy         string
}

func (uc *UseCase) CreateExecution(ctx context.Context, p CreateExecutionParams) (*domain.WorkflowExecution, error) {
	e := &domain.WorkflowExecution{
		SessionID:         p.SessionID,
		WorkflowID:        p.WorkflowID,
		WorkflowVersionID: p.WorkflowVersionID,
		ExecutionType:     p.ExecutionType,
		BlockID:           p.BlockID,
		StartedBy:         p.StartedBy,
	}
	if err := uc.repo.CreateExecution(ctx, e); err != nil {
		return nil, err
	}
	return e, nil
}

func (uc *UseCase) GetExecution(ctx context.Context, id string) (*domain.WorkflowExecution, error) {
	e, err := uc.repo.GetExecution(ctx, id)
	if err != nil {
		return nil, err
	}
	if e == nil {
		return nil, ErrNotFound
	}
	return e, nil
}

func (uc *UseCase) UpdateExecution(ctx context.Context, id, status string, durationMs *int64, resultJSON []byte, errMsg *string) error {
	return uc.repo.UpdateExecution(ctx, id, status, durationMs, resultJSON, errMsg)
}

func (uc *UseCase) ListLogs(ctx context.Context, executionID string) ([]domain.WorkflowExecutionLog, error) {
	return uc.repo.ListLogs(ctx, executionID)
}

// ── Deployments ────────────────────────────────────────────────────────────────

type CreateDeploymentParams struct {
	ProjectID         string
	WorkflowVersionID string
	EdgeID            string
	ModelVersionID    *string
	ConfigOverrides   []byte
	// SecretValues are plaintext KEY -> value pairs, already validated
	// against the version's references; they are sealed before persistence.
	SecretValues map[string]string
	CreatedBy    string
}

func (uc *UseCase) CreateDeployment(ctx context.Context, p CreateDeploymentParams) (*domain.WorkflowDeployment, error) {
	cfg := p.ConfigOverrides
	if len(cfg) == 0 {
		cfg = []byte("{}")
	}
	sec, err := uc.sealSecretValues(p.ProjectID, p.EdgeID, p.WorkflowVersionID, p.SecretValues)
	if err != nil {
		return nil, err
	}
	d := &domain.WorkflowDeployment{
		ProjectID:         p.ProjectID,
		WorkflowVersionID: p.WorkflowVersionID,
		EdgeID:            p.EdgeID,
		ModelVersionID:    p.ModelVersionID,
		ConfigOverrides:   cfg,
		SecretBindings:    sec,
		CreatedBy:         p.CreatedBy,
	}
	if err := uc.repo.CreateDeployment(ctx, d); err != nil {
		return nil, err
	}
	uc.notifyDeploymentEdge(d.EdgeID)
	return d, nil
}

func (uc *UseCase) GetDeployment(ctx context.Context, id string) (*domain.WorkflowDeployment, error) {
	d, err := uc.repo.GetDeployment(ctx, id)
	if err != nil {
		return nil, err
	}
	if d == nil {
		return nil, ErrNotFound
	}
	return d, nil
}

func (uc *UseCase) ListDeployments(ctx context.Context, projectID string) ([]domain.WorkflowDeployment, error) {
	return uc.repo.ListDeployments(ctx, projectID)
}

// deploymentEdgeID looks up id's owning edge so mutation methods that only
// take an id can still wake the right Edge's long-poll. Best-effort: a
// lookup failure just means the ticker fallback (not this hub) wakes the
// poll instead, so the error is swallowed here rather than propagated.
func (uc *UseCase) deploymentEdgeID(ctx context.Context, id string) string {
	d, err := uc.repo.GetDeployment(ctx, id)
	if err != nil || d == nil {
		return ""
	}
	return d.EdgeID
}

func (uc *UseCase) UpgradeDeployment(ctx context.Context, id string) (int, error) {
	rev, err := uc.repo.BumpDesiredRevision(ctx, id)
	if err == nil {
		uc.notifyDeploymentEdge(uc.deploymentEdgeID(ctx, id))
	}
	return rev, err
}

func (uc *UseCase) UpdateDeploymentStatus(ctx context.Context, id, status string, revision *int, deployedAt *time.Time, lastError *string) error {
	edgeID := uc.deploymentEdgeID(ctx, id)
	if err := uc.repo.UpdateDeploymentStatus(ctx, id, status, revision, deployedAt, lastError); err != nil {
		return err
	}
	uc.notifyDeploymentEdge(edgeID)
	return nil
}

func (uc *UseCase) StartDeployment(ctx context.Context, id string) error {
	edgeID := uc.deploymentEdgeID(ctx, id)
	if err := uc.repo.UpdateDeploymentStatus(ctx, id, domain.DeployStatusPending, nil, nil, nil); err != nil {
		return err
	}
	uc.notifyDeploymentEdge(edgeID)
	return nil
}

func (uc *UseCase) StopDeployment(ctx context.Context, id string) error {
	edgeID := uc.deploymentEdgeID(ctx, id)
	if err := uc.repo.UpdateDeploymentStatus(ctx, id, domain.DeployStatusStopped, nil, nil, nil); err != nil {
		return err
	}
	uc.notifyDeploymentEdge(edgeID)
	return nil
}

func (uc *UseCase) RemoveDeployment(ctx context.Context, id string) error {
	edgeID := uc.deploymentEdgeID(ctx, id)
	if err := uc.repo.RemoveDeployment(ctx, id); err != nil {
		return err
	}
	uc.notifyDeploymentEdge(edgeID)
	return nil
}

func (uc *UseCase) ReportDeploymentProgress(ctx context.Context, id, status string, progress int, message, errMsg string, deployedRevision *int) error {
	edgeID := uc.deploymentEdgeID(ctx, id)
	if err := uc.repo.ReportDeploymentProgress(ctx, id, status, progress, message, errMsg, deployedRevision); err != nil {
		return err
	}
	uc.notifyDeploymentEdge(edgeID)
	return nil
}

// ── Edge-facing deployment discovery ────────────────────────────────────────────

const deploymentLongPollWait = 18 * time.Second

// ListDesiredForEdge returns the full current desired-state snapshot for
// edgeID (used by the Edge supervisor to reconcile on every wake).
func (uc *UseCase) ListDesiredForEdge(ctx context.Context, edgeID string) ([]domain.WorkflowDeployment, error) {
	return uc.repo.ListDeploymentsByEdge(ctx, edgeID)
}

// LongPollDeploymentsForEdge follows the same "since" cursor contract as the
// Live Preview frame poll (after=N), generalized from a single sequence
// number to a whole-list fingerprint: the caller passes back whatever
// cursor it was given last time, and this returns immediately with a fresh
// cursor the moment the snapshot's fingerprint differs from `since` —
// including the very first call (empty since never matches). If the
// fingerprint still matches, it blocks (up to 18s, woken early by the hub
// on any mutation) before re-checking and returning current truth either
// way.
//
// A cursor-less design was tried first and rejected: returning immediately
// whenever the list is non-empty seems right until a deployment is
// long-running (the common case) — its mere presence in the list would
// make every single poll resolve instantly forever, hot-looping the same
// way today's CORS-header fix eliminated on the frame-poll path (see
// plan.md's Change Log). And blocking a fixed short interval regardless of
// content (an even earlier attempt) meant every poll always cost that
// latency even when nothing had changed. A real change-detection cursor is
// the only design that is both instant-on-change and idle-quiet.
func (uc *UseCase) LongPollDeploymentsForEdge(ctx context.Context, edgeID, since string) ([]domain.WorkflowDeployment, string, error) {
	cur, err := uc.repo.ListDeploymentsByEdge(ctx, edgeID)
	if err != nil {
		return nil, "", err
	}
	cursor := deploymentSnapshotFingerprint(cur)
	if cursor != since || uc.hub == nil {
		return cur, cursor, nil
	}

	ch := uc.hub.Subscribe(edgeID)
	defer uc.hub.Unsubscribe(edgeID, ch)

	timer := time.NewTimer(deploymentLongPollWait)
	defer timer.Stop()

	select {
	case <-ctx.Done():
	case <-timer.C:
	case <-ch:
	}
	// Use a fresh context for the final read: ctx may already be cancelled
	// (a normal outcome, not an error, when the wait ended via ctx.Done or
	// the caller's own request scope closed) and this query is a fast
	// single-table SELECT that should still complete rather than fail.
	readCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cur, err = uc.repo.ListDeploymentsByEdge(readCtx, edgeID)
	if err != nil {
		return nil, "", err
	}
	return cur, deploymentSnapshotFingerprint(cur), nil
}

// deploymentSnapshotFingerprint is an opaque cursor that changes whenever
// anything the Edge needs to react to changes — id set, status, or either
// revision counter — for any deployment in the snapshot.
func deploymentSnapshotFingerprint(deployments []domain.WorkflowDeployment) string {
	h := sha256.New()
	for _, d := range deployments {
		fmt.Fprintf(h, "%s|%s|%d|%d\n", d.ID, d.Status, d.DesiredRevision, d.DeployedRevision)
	}
	return fmt.Sprintf("%x", h.Sum(nil))
}

// GetWorkflowVersionForEdge returns a published version's definition +
// runtime lock, authorized as "edgeID has a non-removed deployment
// referencing versionID" rather than a bare ID lookup — an Edge must not be
// able to fetch an arbitrary version it was never deployed.
func (uc *UseCase) GetWorkflowVersionForEdge(ctx context.Context, versionID, edgeID string) (*domain.WorkflowVersion, error) {
	deployments, err := uc.repo.ListDeploymentsByEdge(ctx, edgeID)
	if err != nil {
		return nil, err
	}
	authorized := false
	for _, d := range deployments {
		if d.WorkflowVersionID == versionID {
			authorized = true
			break
		}
	}
	if !authorized {
		return nil, ErrNotFound
	}
	v, err := uc.repo.GetWorkflowVersionByID(ctx, versionID)
	if err != nil {
		return nil, err
	}
	if v == nil {
		return nil, ErrNotFound
	}
	return v, nil
}
