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
)

type UseCase struct {
	repo repository.WorkflowRepository
}

func New(repo repository.WorkflowRepository) *UseCase {
	return &UseCase{repo: repo}
}

// ── Workflows ──────────────────────────────────────────────────────────────────

type CreateWorkflowParams struct {
	ProjectID   string
	WorkflowKey string
	Name        string
	Description string
	CreatedBy   string
}

func (uc *UseCase) CreateWorkflow(ctx context.Context, p CreateWorkflowParams) (*domain.Workflow, error) {
	w := &domain.Workflow{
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

func (uc *UseCase) ListWorkflows(ctx context.Context, projectID string) ([]domain.Workflow, error) {
	return uc.repo.ListWorkflows(ctx, projectID)
}

func (uc *UseCase) SaveDraft(ctx context.Context, id string, draftJSON []byte, updatedBy string, expectedUpdatedAt time.Time) (time.Time, error) {
	return uc.repo.SaveDraft(ctx, id, draftJSON, updatedBy, expectedUpdatedAt)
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

func (uc *UseCase) ListWorkflowVersions(ctx context.Context, workflowID string) ([]domain.WorkflowVersion, error) {
	return uc.repo.ListWorkflowVersions(ctx, workflowID)
}

// ── Sessions ───────────────────────────────────────────────────────────────────

func (uc *UseCase) CreateSession(ctx context.Context, workflowID, userID string) (*domain.WorkflowRuntimeSession, error) {
	s := &domain.WorkflowRuntimeSession{
		WorkflowID: workflowID,
		UserID:     userID,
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
	SecretBindings    []byte
	CreatedBy         string
}

func (uc *UseCase) CreateDeployment(ctx context.Context, p CreateDeploymentParams) (*domain.WorkflowDeployment, error) {
	cfg := p.ConfigOverrides
	if len(cfg) == 0 {
		cfg = []byte("{}")
	}
	sec := p.SecretBindings
	if len(sec) == 0 {
		sec = []byte("{}")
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

func (uc *UseCase) UpgradeDeployment(ctx context.Context, id string) (int, error) {
	return uc.repo.BumpDesiredRevision(ctx, id)
}

func (uc *UseCase) UpdateDeploymentStatus(ctx context.Context, id, status string, revision *int, deployedAt *time.Time, lastError *string) error {
	return uc.repo.UpdateDeploymentStatus(ctx, id, status, revision, deployedAt, lastError)
}

func (uc *UseCase) StartDeployment(ctx context.Context, id string) error {
	return uc.repo.UpdateDeploymentStatus(ctx, id, domain.DeployStatusPending, nil, nil, nil)
}

func (uc *UseCase) StopDeployment(ctx context.Context, id string) error {
	return uc.repo.UpdateDeploymentStatus(ctx, id, domain.DeployStatusStopped, nil, nil, nil)
}

func (uc *UseCase) RemoveDeployment(ctx context.Context, id string) error {
	return uc.repo.RemoveDeployment(ctx, id)
}

func (uc *UseCase) ReportDeploymentProgress(ctx context.Context, id, status string, progress int, message, errMsg string) error {
	return uc.repo.ReportDeploymentProgress(ctx, id, status, progress, message, errMsg)
}
