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

func (r *postgresModelRepo) UpdateJobStatus(ctx context.Context, id, status string, progress int, message string, metrics []byte) error {
	if status == domain.JobStatusRunning {
		if len(metrics) > 0 {
			_, err := r.db.ExecContext(ctx,
				`UPDATE training_jobs SET status = $2, progress = $3, progress_msg = $4, metrics = $5, updated_at = NOW(), started_at = COALESCE(started_at, NOW()) WHERE id = $1`,
				id, status, progress, message, metrics)
			return err
		}
		_, err := r.db.ExecContext(ctx,
			`UPDATE training_jobs SET status = $2, progress = $3, progress_msg = $4, updated_at = NOW(), started_at = COALESCE(started_at, NOW()) WHERE id = $1`,
			id, status, progress, message)
		return err
	}
	if len(metrics) > 0 {
		_, err := r.db.ExecContext(ctx,
			`UPDATE training_jobs SET status = $2, progress = $3, progress_msg = $4, metrics = $5, updated_at = NOW() WHERE id = $1`,
			id, status, progress, message, metrics)
		return err
	}
	_, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs SET status = $2, progress = $3, progress_msg = $4, updated_at = NOW() WHERE id = $1`,
		id, status, progress, message)
	return err
}

func (r *postgresModelRepo) AssignWorker(ctx context.Context, jobID, workerID string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs SET worker_id = $2, updated_at = NOW() WHERE id = $1`,
		jobID, workerID)
	return err
}

func (r *postgresModelRepo) CompleteJob(ctx context.Context, id string, result []byte, metrics []byte) error {
	if len(metrics) > 0 {
		_, err := r.db.ExecContext(ctx,
			`UPDATE training_jobs SET status = 'completed', progress = 100, result = $2, metrics = $3, completed_at = NOW(), updated_at = NOW() WHERE id = $1`,
			id, result, metrics)
		return err
	}
	_, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs SET status = 'completed', progress = 100, result = $2, completed_at = NOW(), updated_at = NOW() WHERE id = $1`,
		id, result)
	return err
}

func (r *postgresModelRepo) FailJob(ctx context.Context, id string, errMsg string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE training_jobs SET status = 'failed', error = $2, completed_at = NOW(), updated_at = NOW() WHERE id = $1`,
		id, errMsg)
	return err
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

func (r *postgresModelRepo) ClaimNextJobs(ctx context.Context, workerID string, jobTypes []string, maxJobs int) ([]domain.TrainingJob, error) {
	if len(jobTypes) == 0 || maxJobs <= 0 {
		return nil, nil
	}
	// Build a placeholder list for job_type IN ($2, $3, ...)
	placeholders := make([]string, len(jobTypes))
	args := []any{workerID}
	for i, jt := range jobTypes {
		args = append(args, jt)
		placeholders[i] = fmt.Sprintf("$%d", i+2)
	}
	args = append(args, maxJobs)
	maxPlaceholder := fmt.Sprintf("$%d", len(args))

	inClause := strings.Join(placeholders, ", ")
	q := fmt.Sprintf(`
		UPDATE training_jobs
		SET status = 'running', worker_id = $1, started_at = COALESCE(started_at, NOW()), updated_at = NOW()
		WHERE id IN (
			SELECT id FROM training_jobs
			WHERE status = 'queued' AND job_type IN (%s)
			ORDER BY created_at ASC
			LIMIT %s
			FOR UPDATE SKIP LOCKED
		)
		RETURNING *`, inClause, maxPlaceholder)

	var jobs []domain.TrainingJob
	err := r.db.SelectContext(ctx, &jobs, q, args...)
	return jobs, err
}

// ── Model Versions ────────────────────────────────────────────────────────────

func (r *postgresModelRepo) CreateModelVersion(ctx context.Context, mv *domain.ModelVersion) error {
	if mv.TaskType == "" {
		mv.TaskType = "detect"
	}
	if len(mv.OutputMetadata) == 0 {
		mv.OutputMetadata = domain.RawJSON(`{}`)
	}
	q := `INSERT INTO model_versions (job_id, project_id, version_num, name, storage_key, storage_bucket, metrics, is_pretrained, task_type, output_metadata)
	      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
	      RETURNING id, created_at`
	return r.db.QueryRowContext(ctx, q,
		mv.JobID, mv.ProjectID, mv.VersionNum, mv.Name,
		mv.StorageKey, mv.StorageBucket, mv.Metrics, mv.IsPretrained, mv.TaskType, mv.OutputMetadata).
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
