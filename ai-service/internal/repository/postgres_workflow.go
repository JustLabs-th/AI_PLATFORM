package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
)

// ErrEdgeTaken means the Edge already has a live workflow (idx_workflows_edge_live).
var ErrEdgeTaken = errors.New("edge already has a workflow")

// workflowWriteError names which unique constraint a failed workflow write hit: the Edge index
// becomes ErrEdgeTaken, the (project, workflow_key) pair becomes ErrConflict.
func workflowWriteError(err error) error {
	var pgErr *pq.Error
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		if pgErr.Constraint == "idx_workflows_edge_live" {
			return ErrEdgeTaken
		}
		return ErrConflict
	}
	return err
}

type postgresWorkflowRepo struct {
	db *sqlx.DB
}

func NewPostgresWorkflowRepo(db *sqlx.DB) WorkflowRepository {
	return &postgresWorkflowRepo{db: db}
}

// ── Workflows ──────────────────────────────────────────────────────────────────

func (r *postgresWorkflowRepo) CreateWorkflow(ctx context.Context, w *domain.Workflow) error {
	q := `INSERT INTO workflows (project_id, workflow_key, name, description, edge_id, created_by, updated_by)
	      VALUES ($1, $2, $3, $4, $5, $6, $6)
	      RETURNING id, status, draft_json, created_at, updated_at`
	err := r.db.QueryRowContext(ctx, q,
		w.ProjectID, w.WorkflowKey, w.Name, w.Description, w.EdgeID, w.CreatedBy).
		Scan(&w.ID, &w.Status, &w.DraftJSON, &w.CreatedAt, &w.UpdatedAt)
	return workflowWriteError(err)
}

// SetWorkflowEdge changes or clears a workflow's Edge together with its rewritten draft, in one
// statement guarded by the draft's updated_at. ErrConflict when the draft changed since it was read,
// ErrEdgeTaken when another live workflow owns the Edge.
func (r *postgresWorkflowRepo) SetWorkflowEdge(ctx context.Context, id string, edgeID *string, draftJSON []byte, updatedBy string, expectedUpdatedAt time.Time) error {
	res, err := r.db.ExecContext(ctx,
		`UPDATE workflows SET edge_id = $2, draft_json = $3, updated_by = $4, updated_at = NOW()
		 WHERE id = $1 AND updated_at = $5`,
		id, edgeID, draftJSON, updatedBy, expectedUpdatedAt)
	if err != nil {
		return workflowWriteError(err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrConflict
	}
	return nil
}

func (r *postgresWorkflowRepo) GetWorkflowByKey(ctx context.Context, projectID, workflowKey string) (*domain.Workflow, error) {
	var w domain.Workflow
	err := r.db.GetContext(ctx, &w,
		`SELECT id, project_id, workflow_key, name, description, status, draft_json, edge_id,
		        created_by, updated_by, created_at, updated_at
		 FROM workflows WHERE project_id = $1 AND workflow_key = $2`,
		projectID, workflowKey)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &w, err
}

func (r *postgresWorkflowRepo) GetWorkflowByID(ctx context.Context, id string) (*domain.Workflow, error) {
	var w domain.Workflow
	err := r.db.GetContext(ctx, &w,
		`SELECT id, project_id, workflow_key, name, description, status, draft_json, edge_id,
		        created_by, updated_by, created_at, updated_at
		 FROM workflows WHERE id = $1`,
		id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &w, err
}

func (r *postgresWorkflowRepo) ListWorkflows(ctx context.Context, projectID string) ([]domain.Workflow, error) {
	var rows []domain.Workflow
	err := r.db.SelectContext(ctx, &rows,
		`SELECT id, project_id, workflow_key, name, description, status, draft_json, edge_id,
		        created_by, updated_by, created_at, updated_at
		 FROM workflows WHERE project_id = $1 AND status != 'archived'
		 ORDER BY created_at ASC`,
		projectID)
	return rows, err
}

func (r *postgresWorkflowRepo) SaveDraft(ctx context.Context, id string, draftJSON []byte, updatedBy string, expectedUpdatedAt time.Time) (time.Time, error) {
	var newUpdatedAt time.Time
	err := r.db.GetContext(ctx, &newUpdatedAt,
		`UPDATE workflows
		 SET draft_json = $2, updated_by = $3, updated_at = NOW()
		 WHERE id = $1 AND updated_at = $4
		 RETURNING updated_at`,
		id, draftJSON, updatedBy, expectedUpdatedAt)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return time.Time{}, ErrConflict
		}
		return time.Time{}, err
	}
	return newUpdatedAt, nil
}

func (r *postgresWorkflowRepo) UpdateWorkflowStatus(ctx context.Context, id, status, updatedBy string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE workflows SET status = $2, updated_by = $3, updated_at = NOW() WHERE id = $1`,
		id, status, updatedBy)
	return err
}

func (r *postgresWorkflowRepo) CountWorkflowDeployments(ctx context.Context, workflowID string) (live, total int, err error) {
	var row struct {
		Live  int `db:"live"`
		Total int `db:"total"`
	}
	err = r.db.GetContext(ctx, &row,
		`SELECT COUNT(*) FILTER (WHERE d.status <> 'removed') AS live, COUNT(*) AS total
		 FROM workflow_deployments d
		 JOIN workflow_versions v ON v.id = d.workflow_version_id
		 WHERE v.workflow_id = $1`,
		workflowID)
	return row.Live, row.Total, err
}

func (r *postgresWorkflowRepo) DeleteWorkflowIfUnused(ctx context.Context, id string) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`DELETE FROM workflows w
		 WHERE w.id = $1
		   AND NOT EXISTS (
		     SELECT 1 FROM workflow_deployments d
		     JOIN workflow_versions v ON v.id = d.workflow_version_id
		     WHERE v.workflow_id = w.id)`,
		id)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// ── Versions ───────────────────────────────────────────────────────────────────

func (r *postgresWorkflowRepo) CreateWorkflowVersion(ctx context.Context, v *domain.WorkflowVersion) error {
	var lockJSON []byte
	if len(v.RuntimeLockJSON) > 0 {
		lockJSON = []byte(v.RuntimeLockJSON)
	}
	status := v.RuntimeStatus
	if status == "" {
		status = "pending"
	}
	q := `INSERT INTO workflow_versions
	      (workflow_id, version_num, definition_json, change_note, definition_sha256,
	       runtime_lock_json, runtime_hash, runtime_status, created_by)
	      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
	      ON CONFLICT (workflow_id, definition_sha256) DO UPDATE
	      SET definition_sha256 = EXCLUDED.definition_sha256
	      RETURNING id, version_num, created_at`
	return r.db.QueryRowContext(ctx, q,
		v.WorkflowID, v.VersionNum, []byte(v.DefinitionJSON), v.ChangeNote, v.DefinitionSHA,
		lockJSON, v.RuntimeHash, status, v.CreatedBy).
		Scan(&v.ID, &v.VersionNum, &v.CreatedAt)
}

func (r *postgresWorkflowRepo) GetWorkflowVersion(ctx context.Context, workflowID string, versionNum int) (*domain.WorkflowVersion, error) {
	var v domain.WorkflowVersion
	err := r.db.GetContext(ctx, &v,
		`SELECT id, workflow_id, version_num, definition_json, change_note, definition_sha256, created_by, created_at
		 FROM workflow_versions WHERE workflow_id = $1 AND version_num = $2`,
		workflowID, versionNum)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &v, err
}

func (r *postgresWorkflowRepo) GetWorkflowVersionByID(ctx context.Context, id string) (*domain.WorkflowVersion, error) {
	var v domain.WorkflowVersion
	err := r.db.GetContext(ctx, &v,
		`SELECT id, workflow_id, version_num, definition_json, change_note, definition_sha256,
		        runtime_lock_json, runtime_hash, runtime_status, created_by, created_at
		 FROM workflow_versions WHERE id = $1`,
		id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &v, err
}

func (r *postgresWorkflowRepo) ListWorkflowVersions(ctx context.Context, workflowID string) ([]domain.WorkflowVersion, error) {
	var rows []domain.WorkflowVersion
	err := r.db.SelectContext(ctx, &rows,
		`SELECT id, workflow_id, version_num, definition_json, change_note, definition_sha256, created_by, created_at
		 FROM workflow_versions WHERE workflow_id = $1 ORDER BY version_num DESC`,
		workflowID)
	return rows, err
}

func (r *postgresWorkflowRepo) GetLatestVersionNum(ctx context.Context, workflowID string) (int, error) {
	var n int
	err := r.db.GetContext(ctx, &n,
		`SELECT COALESCE(MAX(version_num), 0) FROM workflow_versions WHERE workflow_id = $1`,
		workflowID)
	return n, err
}

// ── Sessions ───────────────────────────────────────────────────────────────────

func (r *postgresWorkflowRepo) CreateSession(ctx context.Context, s *domain.WorkflowRuntimeSession) error {
	q := `INSERT INTO workflow_runtime_sessions (workflow_id, user_id, definition_json, status)
	      VALUES ($1, $2, $3, 'starting')
	      RETURNING id, started_at, last_activity_at`
	return r.db.QueryRowContext(ctx, q, s.WorkflowID, s.UserID, []byte(s.DefinitionJSON)).
		Scan(&s.ID, &s.StartedAt, &s.LastActivityAt)
}

func (r *postgresWorkflowRepo) GetSession(ctx context.Context, id string) (*domain.WorkflowRuntimeSession, error) {
	var s domain.WorkflowRuntimeSession
	err := r.db.GetContext(ctx, &s, `SELECT * FROM workflow_runtime_sessions WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &s, err
}

func (r *postgresWorkflowRepo) UpdateSessionStatus(ctx context.Context, id, status string, runtimeID *string, lastError *string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE workflow_runtime_sessions
		 SET status = $2, runtime_id = COALESCE($3, runtime_id),
		     last_error = $4, last_activity_at = NOW()
		 WHERE id = $1`,
		id, status, runtimeID, lastError)
	return err
}

func (r *postgresWorkflowRepo) StopSession(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE workflow_runtime_sessions
		 SET status = 'stopped', stopped_at = NOW(), last_activity_at = NOW()
		 WHERE id = $1`,
		id)
	return err
}

// ── Executions ─────────────────────────────────────────────────────────────────

func (r *postgresWorkflowRepo) CreateExecution(ctx context.Context, e *domain.WorkflowExecution) error {
	q := `INSERT INTO workflow_executions
	      (session_id, workflow_id, workflow_version_id, execution_type, block_id, status, started_by)
	      VALUES ($1, $2, $3, $4, $5, 'queued', $6)
	      RETURNING id, created_at`
	return r.db.QueryRowContext(ctx, q,
		e.SessionID, e.WorkflowID, e.WorkflowVersionID, e.ExecutionType, e.BlockID, e.StartedBy).
		Scan(&e.ID, &e.CreatedAt)
}

func (r *postgresWorkflowRepo) GetExecution(ctx context.Context, id string) (*domain.WorkflowExecution, error) {
	var e domain.WorkflowExecution
	err := r.db.GetContext(ctx, &e, `SELECT * FROM workflow_executions WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &e, err
}

func (r *postgresWorkflowRepo) UpdateExecution(ctx context.Context, id, status string, durationMs *int64, resultJSON []byte, errMsg *string) error {
	var completedAt *time.Time
	if status == domain.ExecStatusCompleted || status == domain.ExecStatusFailed ||
		status == domain.ExecStatusCancelled || status == domain.ExecStatusTimeout {
		now := time.Now()
		completedAt = &now
	}
	_, err := r.db.ExecContext(ctx,
		`UPDATE workflow_executions
		 SET status = $2, duration_ms = $3, result_json = $4, error = $5, completed_at = $6
		 WHERE id = $1`,
		id, status, durationMs, resultJSON, errMsg, completedAt)
	return err
}

// ── Logs ───────────────────────────────────────────────────────────────────────

func (r *postgresWorkflowRepo) InsertLog(ctx context.Context, l *domain.WorkflowExecutionLog) error {
	q := `INSERT INTO workflow_execution_logs (execution_id, sequence_num, block_id, level, message, payload)
	      VALUES ($1, $2, $3, $4, $5, $6)
	      RETURNING id, created_at`
	return r.db.QueryRowContext(ctx, q,
		l.ExecutionID, l.SequenceNum, l.BlockID, l.Level, l.Message, []byte(l.Payload)).
		Scan(&l.ID, &l.CreatedAt)
}

func (r *postgresWorkflowRepo) ListLogs(ctx context.Context, executionID string) ([]domain.WorkflowExecutionLog, error) {
	var rows []domain.WorkflowExecutionLog
	err := r.db.SelectContext(ctx, &rows,
		`SELECT id, execution_id, sequence_num, block_id, level, message, payload, created_at
		 FROM workflow_execution_logs WHERE execution_id = $1 ORDER BY sequence_num ASC`,
		executionID)
	return rows, err
}

// ── Deployments ────────────────────────────────────────────────────────────────

func (r *postgresWorkflowRepo) CreateDeployment(ctx context.Context, d *domain.WorkflowDeployment) error {
	q := `WITH target_workflow AS (
	        SELECT workflow_id FROM workflow_versions WHERE id = $2
	      ), retired AS (
	        UPDATE workflow_deployments existing
	           SET status = 'remove_pending', updated_at = NOW()
	         WHERE existing.edge_id = $3
	           AND existing.workflow_version_id <> $2
	           AND existing.status NOT IN ('removed', 'remove_pending')
	           AND EXISTS (
	             SELECT 1 FROM workflow_versions old_version, target_workflow target
	              WHERE old_version.id = existing.workflow_version_id
	                AND old_version.workflow_id = target.workflow_id
	           )
	        RETURNING existing.id
	      )
	      INSERT INTO workflow_deployments
	      (project_id, workflow_version_id, edge_id, model_version_id,
	       config_overrides, secret_bindings, created_by)
	      VALUES ($1, $2, $3, $4, $5, $6, $7)
	      ON CONFLICT (edge_id, workflow_version_id) DO UPDATE SET
	        model_version_id = EXCLUDED.model_version_id,
	        config_overrides = EXCLUDED.config_overrides,
	        secret_bindings = EXCLUDED.secret_bindings,
	        desired_revision = workflow_deployments.desired_revision + 1,
	        status = 'pending',
	        install_progress = 0,
	        install_message = NULL,
	        last_error = NULL,
	        updated_at = NOW()
	      RETURNING id, desired_revision, deployed_revision, status, created_at, updated_at`
	return r.db.QueryRowContext(ctx, q,
		d.ProjectID, d.WorkflowVersionID, d.EdgeID, d.ModelVersionID,
		[]byte(d.ConfigOverrides), []byte(d.SecretBindings), d.CreatedBy).
		Scan(&d.ID, &d.DesiredRevision, &d.DeployedRevision, &d.Status, &d.CreatedAt, &d.UpdatedAt)
}

func (r *postgresWorkflowRepo) GetDeployment(ctx context.Context, id string) (*domain.WorkflowDeployment, error) {
	// Explicit columns, not SELECT * — the table also carries
	// install_progress/install_message (ReportDeploymentProgress), which
	// domain.WorkflowDeployment has no fields for; SELECT * made sqlx's
	// GetContext fail with a "missing destination name" scan error on every
	// call, silently surfacing as a generic "not found" wherever the caller
	// (like edgeReportDeploymentStatus's ownership check) maps any error to
	// 404 without distinguishing the cause.
	var d domain.WorkflowDeployment
	err := r.db.GetContext(ctx, &d,
		`SELECT id, project_id, workflow_version_id, edge_id, model_version_id,
		        desired_revision, deployed_revision, status, install_progress, install_message,
		        config_overrides,
		        deployed_at, last_heartbeat_at, last_error, created_by, created_at, updated_at
		 FROM workflow_deployments WHERE id = $1`,
		id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &d, err
}

func (r *postgresWorkflowRepo) GetDeploymentSecretBindings(ctx context.Context, id string) (*domain.WorkflowDeployment, error) {
	var d domain.WorkflowDeployment
	err := r.db.GetContext(ctx, &d,
		`SELECT id, project_id, workflow_version_id, edge_id, status, secret_bindings
		 FROM workflow_deployments WHERE id = $1`,
		id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &d, err
}

func (r *postgresWorkflowRepo) ListDeployments(ctx context.Context, projectID string) ([]domain.WorkflowDeployment, error) {
	var rows []domain.WorkflowDeployment
	err := r.db.SelectContext(ctx, &rows,
		`SELECT id, project_id, workflow_version_id, edge_id, model_version_id,
		        desired_revision, deployed_revision, status, install_progress, install_message,
		        config_overrides,
		        deployed_at, last_heartbeat_at, last_error, created_by, created_at, updated_at
		 FROM workflow_deployments WHERE project_id = $1 ORDER BY created_at DESC`,
		projectID)
	return rows, err
}

func (r *postgresWorkflowRepo) ListDeploymentsByEdge(ctx context.Context, edgeID string) ([]domain.WorkflowDeployment, error) {
	var rows []domain.WorkflowDeployment
	err := r.db.SelectContext(ctx, &rows,
		`SELECT id, project_id, workflow_version_id, edge_id, model_version_id,
		        desired_revision, deployed_revision, status, install_progress, install_message,
		        config_overrides,
		        deployed_at, last_heartbeat_at, last_error, created_by, created_at, updated_at
		 FROM workflow_deployments WHERE edge_id = $1 AND status <> $2 ORDER BY created_at ASC`,
		edgeID, domain.DeployStatusRemoved)
	return rows, err
}

func (r *postgresWorkflowRepo) UpdateDeploymentStatus(ctx context.Context, id, status string, revision *int, deployedAt *time.Time, lastError *string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE workflow_deployments
		 SET status = $2,
		     deployed_revision = COALESCE($3, deployed_revision),
		     deployed_at = COALESCE($4, deployed_at),
		     last_error = $5,
		     updated_at = NOW()
		 WHERE id = $1`,
		id, status, revision, deployedAt, lastError)
	return err
}

func (r *postgresWorkflowRepo) BumpDesiredRevision(ctx context.Context, id string) (int, error) {
	var newRevision int
	err := r.db.GetContext(ctx, &newRevision,
		`UPDATE workflow_deployments
		 SET desired_revision = desired_revision + 1, updated_at = NOW()
		 WHERE id = $1
		 RETURNING desired_revision`,
		id)
	return newRevision, err
}

func (r *postgresWorkflowRepo) RemoveDeployment(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE workflow_deployments
		 SET status = 'remove_pending', updated_at = NOW()
		 WHERE id = $1 AND status NOT IN ('removed', 'remove_pending')`,
		id)
	return err
}

// ── Workflow Runtimes ──────────────────────────────────────────────────────────

func (r *postgresWorkflowRepo) GetOrCreateRuntime(ctx context.Context, runtimeHash, pythonVersion, platform string, lockJSON []byte) (*domain.WorkflowRuntime, error) {
	var rt domain.WorkflowRuntime
	err := r.db.GetContext(ctx, &rt,
		`INSERT INTO workflow_runtimes (runtime_hash, python_version, platform, lock_json, status)
		 VALUES ($1, $2, $3, $4, 'ready')
		 ON CONFLICT (runtime_hash) DO UPDATE SET updated_at = NOW()
		 RETURNING *`,
		runtimeHash, pythonVersion, platform, lockJSON)
	return &rt, err
}

func (r *postgresWorkflowRepo) GetRuntimeByID(ctx context.Context, id string) (*domain.WorkflowRuntime, error) {
	var rt domain.WorkflowRuntime
	err := r.db.GetContext(ctx, &rt, `SELECT * FROM workflow_runtimes WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &rt, err
}

// ── Runtime Installations ──────────────────────────────────────────────────────

func (r *postgresWorkflowRepo) CreateInstallation(ctx context.Context, inst *domain.WorkflowRuntimeInstallation) error {
	return r.db.QueryRowContext(ctx,
		`INSERT INTO workflow_runtime_installations (runtime_id, edge_id)
		 VALUES ($1, $2)
		 ON CONFLICT (runtime_id, edge_id) DO UPDATE
		     SET status     = CASE WHEN workflow_runtime_installations.status = 'failed' THEN 'queued'
		                           ELSE workflow_runtime_installations.status END,
		         error      = CASE WHEN workflow_runtime_installations.status = 'failed' THEN NULL
		                           ELSE workflow_runtime_installations.error END,
		         updated_at = NOW()
		 RETURNING id, runtime_id, edge_id, status, progress, message, error, created_at, updated_at`,
		inst.RuntimeID, inst.EdgeID).
		Scan(&inst.ID, &inst.RuntimeID, &inst.EdgeID, &inst.Status, &inst.Progress,
			&inst.Message, &inst.Error, &inst.CreatedAt, &inst.UpdatedAt)
}

func (r *postgresWorkflowRepo) GetInstallation(ctx context.Context, id string) (*domain.WorkflowRuntimeInstallation, error) {
	var inst domain.WorkflowRuntimeInstallation
	err := r.db.GetContext(ctx, &inst, `SELECT * FROM workflow_runtime_installations WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &inst, err
}

func (r *postgresWorkflowRepo) GetInstallationByRuntimeEdge(ctx context.Context, runtimeID, edgeID string) (*domain.WorkflowRuntimeInstallation, error) {
	var inst domain.WorkflowRuntimeInstallation
	err := r.db.GetContext(ctx, &inst,
		`SELECT * FROM workflow_runtime_installations WHERE runtime_id = $1 AND edge_id = $2`,
		runtimeID, edgeID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &inst, err
}

func (r *postgresWorkflowRepo) UpdateInstallationProgress(ctx context.Context, id, status string, progress int, message, errMsg string) error {
	var msgPtr, errPtr *string
	if message != "" {
		msgPtr = &message
	}
	if errMsg != "" {
		errPtr = &errMsg
	}
	_, err := r.db.ExecContext(ctx,
		`UPDATE workflow_runtime_installations
		 SET status = $2, progress = $3, message = $4, error = $5, updated_at = NOW()
		 WHERE id = $1`,
		id, status, progress, msgPtr, errPtr)
	return err
}

func (r *postgresWorkflowRepo) ClaimNextInstallation(ctx context.Context, edgeID string) (*domain.WorkflowRuntimeInstallation, error) {
	var inst domain.WorkflowRuntimeInstallation
	err := r.db.GetContext(ctx, &inst,
		`UPDATE workflow_runtime_installations
		 SET status = 'resolving', updated_at = NOW()
		 WHERE id = (
		     SELECT id FROM workflow_runtime_installations
		     WHERE edge_id = $1 AND status = 'queued'
		     ORDER BY created_at ASC
		     LIMIT 1
		     FOR UPDATE SKIP LOCKED
		 )
		 RETURNING *`,
		edgeID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &inst, err
}

func (r *postgresWorkflowRepo) ReportDeploymentProgress(ctx context.Context, id, status string, progress int, message, errMsg string, deployedRevision *int) error {
	var errPtr *string
	if errMsg != "" {
		errPtr = &errMsg
	}
	_, err := r.db.ExecContext(ctx,
		`UPDATE workflow_deployments
		 SET status = $2, install_progress = $3, install_message = $4,
		     last_error = $5, deployed_revision = COALESCE($6, deployed_revision), updated_at = NOW()
		 WHERE id = $1 AND status NOT IN ('remove_pending', 'removed')`,
		id, status, progress, message, errPtr, deployedRevision)
	return err
}

func (r *postgresWorkflowRepo) ListDeploymentIDsByEdgeAndRuntime(ctx context.Context, edgeID, runtimeID string) ([]string, error) {
	var ids []string
	err := r.db.SelectContext(ctx, &ids,
		`SELECT DISTINCT d.id
		 FROM workflow_deployments d
		 JOIN workflow_versions v ON v.id = d.workflow_version_id
		 JOIN workflow_runtimes rt ON rt.runtime_hash = v.runtime_hash
		 WHERE d.edge_id = $1 AND rt.id = $2 AND d.status != 'removed'`,
		edgeID, runtimeID)
	return ids, err
}
