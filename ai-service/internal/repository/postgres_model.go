package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jmoiron/sqlx"
)

type postgresModelRepo struct {
	db *sqlx.DB
}

func NewPostgresModelRepo(db *sqlx.DB) ModelRepository {
	return &postgresModelRepo{db: db}
}

// ── Workers ───────────────────────────────────────────────────────────────────

func (r *postgresModelRepo) RegisterWorker(ctx context.Context, w *domain.Worker) error {
	q := `INSERT INTO workers (worker_key, worker_type, status)
	      VALUES ($1, $2, 'idle')
	      ON CONFLICT (worker_key) DO UPDATE SET status = 'idle', last_heartbeat = NOW()
	      RETURNING id, created_at`
	return r.db.QueryRowContext(ctx, q, w.WorkerKey, w.WorkerType).
		Scan(&w.ID, &w.CreatedAt)
}

func (r *postgresModelRepo) GetWorkerByKey(ctx context.Context, key string) (*domain.Worker, error) {
	var w domain.Worker
	err := r.db.GetContext(ctx, &w, `SELECT * FROM workers WHERE worker_key = $1`, key)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &w, err
}

func (r *postgresModelRepo) UpdateWorkerHeartbeat(ctx context.Context, id, status string) error {
	now := time.Now()
	_, err := r.db.ExecContext(ctx,
		`UPDATE workers SET status = $2, last_heartbeat = $3 WHERE id = $1`,
		id, status, now)
	return err
}

func (r *postgresModelRepo) ListWorkers(ctx context.Context) ([]domain.Worker, error) {
	var rows []domain.Worker
	err := r.db.SelectContext(ctx, &rows, `SELECT * FROM workers ORDER BY created_at DESC`)
	return rows, err
}

func (r *postgresModelRepo) DeleteWorker(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM workers WHERE id = $1`, id)
	return err
}

// ── Training Jobs ─────────────────────────────────────────────────────────────

func (r *postgresModelRepo) CreateJob(ctx context.Context, j *domain.TrainingJob) error {
	q := `INSERT INTO training_jobs (project_id, dataset_id, job_type, status, progress, payload, created_by)
	      VALUES ($1, $2, $3, 'queued', 0, $4, $5)
	      RETURNING id, created_at, updated_at`
	return r.db.QueryRowContext(ctx, q,
		j.ProjectID, j.DatasetID, j.JobType, j.Payload, j.CreatedBy).
		Scan(&j.ID, &j.CreatedAt, &j.UpdatedAt)
}

func (r *postgresModelRepo) GetJobByID(ctx context.Context, id string) (*domain.TrainingJob, error) {
	var j domain.TrainingJob
	err := r.db.GetContext(ctx, &j, `SELECT * FROM training_jobs WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &j, err
}

func (r *postgresModelRepo) ListJobs(ctx context.Context, projectID string, status string) ([]domain.TrainingJob, error) {
	var rows []domain.TrainingJob
	if status != "" {
		err := r.db.SelectContext(ctx, &rows,
			`SELECT * FROM training_jobs WHERE project_id = $1 AND status = $2 ORDER BY created_at DESC`,
			projectID, status)
		return rows, err
	}
	err := r.db.SelectContext(ctx, &rows,
		`SELECT * FROM training_jobs WHERE project_id = $1 ORDER BY created_at DESC`,
		projectID)
	return rows, err
}

// UpdateJobProgress records progress for a job a worker still holds and
// renews its lease. It never changes status: a late progress report must not
// turn a cancelling job back into running, or a finished one back into a live one.
func (r *postgresModelRepo) UpdateJobProgress(ctx context.Context, id string, progress int, message string, metrics []byte, lease time.Duration) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs
		    SET progress = $2, progress_msg = $3, metrics = COALESCE($4, metrics),
		        lease_expires_at = NOW() + make_interval(secs => $5),
		        started_at = COALESCE(started_at, NOW()), updated_at = NOW()
		  WHERE id = $1 AND status IN ('running', 'cancelling')`,
		id, progress, message, nullableJSON(metrics), lease.Seconds())
	return affected(res, err)
}

func affected(res sql.Result, err error) (bool, error) {
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

func (r *postgresModelRepo) AssignWorker(ctx context.Context, jobID, workerID string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs SET worker_id = $2, updated_at = NOW() WHERE id = $1`,
		jobID, workerID)
	return err
}

// CompleteJob moves a held job to completed. false means it was no longer
// running (already finished, failed, or reclaimed) - the caller treats a
// repeated completion as a no-op.
func (r *postgresModelRepo) CompleteJob(ctx context.Context, id string, result []byte, metrics []byte) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs
		    SET status = 'completed', progress = 100, result = $2, metrics = COALESCE($3, metrics),
		        lease_expires_at = NULL, completed_at = NOW(), updated_at = NOW()
		  WHERE id = $1 AND status IN ('running', 'cancelling')`,
		id, nullableJSON(result), nullableJSON(metrics))
	return affected(res, err)
}

// FailJob ends a non-terminal job: cancelling becomes cancelled, anything else
// failed. A terminal job is left alone (false).
func (r *postgresModelRepo) FailJob(ctx context.Context, id string, errMsg string) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs
		    SET status = CASE WHEN status = 'cancelling' THEN 'cancelled' ELSE 'failed' END,
		        error = $2, lease_expires_at = NULL, completed_at = NOW(), updated_at = NOW()
		  WHERE id = $1 AND status IN ('queued', 'running', 'cancelling')`,
		id, errMsg)
	return affected(res, err)
}

func (r *postgresModelRepo) CancelJob(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs SET status = 'cancelling', updated_at = NOW()
		 WHERE id = $1 AND status IN ('queued', 'running', 'cancelling')`,
		id)
	return err
}

func (r *postgresModelRepo) ListCancellingJobsForWorker(ctx context.Context, workerID string) ([]string, error) {
	var ids []string
	err := r.db.SelectContext(ctx, &ids,
		`SELECT id FROM training_jobs WHERE worker_id = $1 AND status = 'cancelling'`,
		workerID)
	return ids, err
}

// ClaimNextJobs claims up to maxJobs queued jobs for a worker under a lease.
// requestID (stable across the worker's retries of one pull) makes the call
// idempotent: if jobs were already claimed under it, those are returned again
// instead of claiming more.
func (r *postgresModelRepo) ClaimNextJobs(ctx context.Context, workerID, requestID string, jobTypes []string, maxJobs int, lease time.Duration) ([]domain.TrainingJob, error) {
	if len(jobTypes) == 0 || maxJobs <= 0 {
		return nil, nil
	}
	if requestID != "" {
		var replay []domain.TrainingJob
		if err := r.db.SelectContext(ctx, &replay,
			`SELECT * FROM training_jobs
			  WHERE worker_id = $1 AND claim_request_id = $2 AND status IN ('running', 'cancelling')`,
			workerID, requestID); err != nil {
			return nil, err
		}
		if len(replay) > 0 {
			return replay, nil
		}
	}
	placeholders := make([]string, len(jobTypes))
	args := []any{workerID, nullableString(requestID), lease.Seconds()}
	for i, jt := range jobTypes {
		args = append(args, jt)
		placeholders[i] = fmt.Sprintf("$%d", len(args))
	}
	args = append(args, maxJobs)
	q := fmt.Sprintf(`
		UPDATE training_jobs
		SET status = 'running', worker_id = $1, claim_request_id = $2,
		    lease_expires_at = NOW() + make_interval(secs => $3), attempts = attempts + 1,
		    started_at = COALESCE(started_at, NOW()), updated_at = NOW()
		WHERE id IN (
			SELECT id FROM training_jobs
			WHERE status = 'queued' AND job_type IN (%s)
			ORDER BY created_at ASC
			LIMIT $%d
			FOR UPDATE SKIP LOCKED
		)
		RETURNING *`, strings.Join(placeholders, ", "), len(args))
	var jobs []domain.TrainingJob
	err := r.db.SelectContext(ctx, &jobs, q, args...)
	return jobs, err
}

func nullableString(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// RenewJobLeases extends the leases of a worker's held jobs. With all=false
// only jobIDs are renewed - a job the worker no longer reports (it restarted,
// or dropped the job) is left to expire.
func (r *postgresModelRepo) RenewJobLeases(ctx context.Context, workerID string, jobIDs []string, all bool, lease time.Duration) error {
	if all {
		_, err := r.db.ExecContext(ctx,
			`UPDATE training_jobs SET lease_expires_at = NOW() + make_interval(secs => $2)
			  WHERE worker_id = $1 AND status IN ('running', 'cancelling')`,
			workerID, lease.Seconds())
		return err
	}
	if len(jobIDs) == 0 {
		return nil
	}
	query, args, err := sqlx.In(
		`UPDATE training_jobs SET lease_expires_at = NOW() + make_interval(secs => ?)
		  WHERE worker_id = ? AND status IN ('running', 'cancelling') AND id::text IN (?)`,
		lease.Seconds(), workerID, jobIDs)
	if err != nil {
		return err
	}
	_, err = r.db.ExecContext(ctx, r.db.Rebind(query), args...)
	return err
}

// ListExpiredJobLeases returns held jobs whose lease has run out.
func (r *postgresModelRepo) ListExpiredJobLeases(ctx context.Context, limit int) ([]domain.TrainingJob, error) {
	var jobs []domain.TrainingJob
	err := r.db.SelectContext(ctx, &jobs,
		`SELECT * FROM training_jobs
		  WHERE status IN ('running', 'cancelling') AND lease_expires_at < NOW()
		  ORDER BY lease_expires_at ASC LIMIT $1`, limit)
	return jobs, err
}

// RequeueExpiredJob puts an expired running job back in the queue - only if it
// is still running with an expired lease (a renewal or completion that raced
// the sweeper wins).
func (r *postgresModelRepo) RequeueExpiredJob(ctx context.Context, id, message string) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs
		    SET status = 'queued', worker_id = NULL, claim_request_id = NULL, lease_expires_at = NULL,
		        progress = 0, progress_msg = $2, updated_at = NOW()
		  WHERE id = $1 AND status = 'running' AND lease_expires_at < NOW()`,
		id, message)
	return affected(res, err)
}

// CloseExpiredJob ends an expired job: cancelling -> cancelled, running -> failed.
func (r *postgresModelRepo) CloseExpiredJob(ctx context.Context, id, errMsg string) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs
		    SET status = CASE WHEN status = 'cancelling' THEN 'cancelled' ELSE 'failed' END,
		        error = $2, lease_expires_at = NULL, completed_at = NOW(), updated_at = NOW()
		  WHERE id = $1 AND status IN ('running', 'cancelling') AND lease_expires_at < NOW()`,
		id, errMsg)
	return affected(res, err)
}

// CompleteJobWithVersion completes a held training job and creates its model
// version in one transaction. The version number is the project's next one,
// serialized per project. false (and no version) when the job was no longer
// running - a repeated /complete must not create a second version.
func (r *postgresModelRepo) CompleteJobWithVersion(ctx context.Context, jobID string, result, metrics []byte, mv *domain.ModelVersion) (bool, error) {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.ExecContext(ctx,
		`UPDATE training_jobs
		    SET status = 'completed', progress = 100, result = $2, metrics = COALESCE($3, metrics),
		        lease_expires_at = NULL, completed_at = NOW(), updated_at = NOW()
		  WHERE id = $1 AND status IN ('running', 'cancelling')`,
		jobID, nullableJSON(result), nullableJSON(metrics))
	if ok, err := affected(res, err); err != nil || !ok {
		return false, err
	}
	// Serialize version numbering per project.
	if _, err := tx.ExecContext(ctx, `SELECT 1 FROM projects WHERE id = $1 FOR UPDATE`, mv.ProjectID); err != nil {
		return false, err
	}
	if err := tx.GetContext(ctx, &mv.VersionNum,
		`SELECT COALESCE(MAX(version_num), 0) + 1 FROM model_versions WHERE project_id = $1`, mv.ProjectID); err != nil {
		return false, err
	}
	if err := insertModelVersion(ctx, tx, mv); err != nil {
		return false, err
	}
	return true, tx.Commit()
}

// ── Model Versions ────────────────────────────────────────────────────────────

func (r *postgresModelRepo) CreateModelVersion(ctx context.Context, mv *domain.ModelVersion) error {
	return insertModelVersion(ctx, r.db, mv)
}

// insertModelVersion writes every artifact key, including onnx_key - it was
// missing from the insert, so exported ONNX files were uploaded but never
// recorded on the version.
func insertModelVersion(ctx context.Context, q sqlx.QueryerContext, mv *domain.ModelVersion) error {
	if mv.TaskType == "" {
		mv.TaskType = "detect"
	}
	if len(mv.OutputMetadata) == 0 {
		mv.OutputMetadata = domain.RawJSON(`{}`)
	}
	return q.QueryRowxContext(ctx,
		`INSERT INTO model_versions (job_id, project_id, version_num, name, storage_key, storage_bucket, onnx_key, metrics, is_pretrained, task_type, output_metadata)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		 RETURNING id, created_at`,
		mv.JobID, mv.ProjectID, mv.VersionNum, mv.Name,
		mv.StorageKey, mv.StorageBucket, mv.OnnxKey, mv.Metrics, mv.IsPretrained, mv.TaskType, mv.OutputMetadata).
		Scan(&mv.ID, &mv.CreatedAt)
}

func (r *postgresModelRepo) GetModelVersionByID(ctx context.Context, id string) (*domain.ModelVersion, error) {
	var mv domain.ModelVersion
	err := r.db.GetContext(ctx, &mv, `SELECT * FROM model_versions WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &mv, err
}

func (r *postgresModelRepo) ListModelVersions(ctx context.Context, projectID string) ([]domain.ModelVersion, error) {
	var rows []domain.ModelVersion
	err := r.db.SelectContext(ctx, &rows,
		`SELECT * FROM model_versions WHERE project_id = $1 ORDER BY version_num DESC`,
		projectID)
	return rows, err
}

// ── Per-epoch Metrics History ────────────────────────────────────────────────

func (r *postgresModelRepo) InsertJobMetrics(ctx context.Context, jobID string, epoch int, metrics []byte) error {
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO training_job_metrics (job_id, epoch, metrics)
		 VALUES ($1, $2, $3)
		 ON CONFLICT (job_id, epoch) DO UPDATE SET metrics = EXCLUDED.metrics`,
		jobID, epoch, metrics)
	return err
}

func (r *postgresModelRepo) ListJobMetrics(ctx context.Context, jobID string) ([]domain.JobMetricsEntry, error) {
	var rows []domain.JobMetricsEntry
	err := r.db.SelectContext(ctx, &rows,
		`SELECT job_id, epoch, metrics, created_at
		 FROM training_job_metrics
		 WHERE job_id = $1
		 ORDER BY epoch ASC`,
		jobID)
	return rows, err
}

// ── Pretrained Model Library ──────────────────────────────────────────────────

type pretrainedRow struct {
	ID            string    `db:"id"`
	Name          string    `db:"name"`
	Description   string    `db:"description"`
	Category      string    `db:"category"`
	LabelsJSON    []byte    `db:"labels"`
	Architecture  string    `db:"architecture"`
	Map50         float64   `db:"map50"`
	Map5095       float64   `db:"map5095"`
	Precision     float64   `db:"precision_val"`
	Recall        float64   `db:"recall_val"`
	TrainedOn     string    `db:"trained_on"`
	ImgSize       int       `db:"img_size"`
	StorageKey    string    `db:"storage_key"`
	StorageBucket string    `db:"storage_bucket"`
	IsActive      bool      `db:"is_active"`
	CreatedAt     time.Time `db:"created_at"`
}

func rowToPretrainedModel(row pretrainedRow) domain.PretrainedModel {
	var labels []string
	if len(row.LabelsJSON) > 0 {
		_ = json.Unmarshal(row.LabelsJSON, &labels)
	}
	if labels == nil {
		labels = []string{}
	}
	return domain.PretrainedModel{
		ID:            row.ID,
		Name:          row.Name,
		Description:   row.Description,
		Category:      row.Category,
		Labels:        labels,
		Architecture:  row.Architecture,
		Map50:         row.Map50,
		Map5095:       row.Map5095,
		Precision:     row.Precision,
		Recall:        row.Recall,
		TrainedOn:     row.TrainedOn,
		ImgSize:       row.ImgSize,
		StorageKey:    row.StorageKey,
		StorageBucket: row.StorageBucket,
		IsActive:      row.IsActive,
		CreatedAt:     row.CreatedAt,
	}
}

func (r *postgresModelRepo) ListPretrainedModels(ctx context.Context) ([]domain.PretrainedModel, error) {
	var rows []pretrainedRow
	err := r.db.SelectContext(ctx, &rows,
		`SELECT id, name, description, category, labels, architecture,
		        map50, map5095, precision_val, recall_val, trained_on, img_size,
		        COALESCE(storage_key,'') AS storage_key,
		        COALESCE(storage_bucket,'') AS storage_bucket,
		        is_active, created_at
		 FROM pretrained_models
		 WHERE is_active = TRUE
		 ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	out := make([]domain.PretrainedModel, len(rows))
	for i, row := range rows {
		out[i] = rowToPretrainedModel(row)
	}
	return out, nil
}

func (r *postgresModelRepo) GetPretrainedModelByID(ctx context.Context, id string) (*domain.PretrainedModel, error) {
	var row pretrainedRow
	err := r.db.GetContext(ctx, &row,
		`SELECT id, name, description, category, labels, architecture,
		        map50, map5095, precision_val, recall_val, trained_on, img_size,
		        COALESCE(storage_key,'') AS storage_key,
		        COALESCE(storage_bucket,'') AS storage_bucket,
		        is_active, created_at
		 FROM pretrained_models WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	m := rowToPretrainedModel(row)
	return &m, nil
}

func (r *postgresModelRepo) CreatePretrainedModel(ctx context.Context, m *domain.PretrainedModel) error {
	labelsJSON, _ := json.Marshal(m.Labels)
	q := `INSERT INTO pretrained_models
		  (name, description, category, labels, architecture,
		   map50, map5095, precision_val, recall_val, trained_on, img_size,
		   storage_key, storage_bucket)
		  VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$12,$13)
		  RETURNING id, created_at`
	return r.db.QueryRowContext(ctx, q,
		m.Name, m.Description, m.Category, string(labelsJSON), m.Architecture,
		m.Map50, m.Map5095, m.Precision, m.Recall, m.TrainedOn, m.ImgSize,
		nullableStr(m.StorageKey), nullableStr(m.StorageBucket)).
		Scan(&m.ID, &m.CreatedAt)
}

func nullableStr(s string) interface{} {
	if s == "" {
		return nil
	}
	return s
}
