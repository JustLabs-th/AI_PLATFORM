package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"ai-service/internal/domain"
	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
)

type PostgresEdgeUpdateRepo struct{ db *sqlx.DB }

func NewPostgresEdgeUpdateRepo(db *sqlx.DB) *PostgresEdgeUpdateRepo {
	return &PostgresEdgeUpdateRepo{db: db}
}

func updateDBError(err error) error {
	var conflict *pq.Error
	if errors.As(err, &conflict) && conflict.Code == "23505" {
		return ErrConflict
	}
	return err
}

func (r *PostgresEdgeUpdateRepo) CreateEdgeRelease(ctx context.Context, release *domain.EdgeRelease) error {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	err = tx.QueryRowContext(ctx, `INSERT INTO edge_agent_releases
	 (id,version,runtime_fingerprint,architecture,sha256,signature,key_id,object_key,size_bytes,created_by)
	 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING created_at`, release.ID, release.Version,
		release.Fingerprint, release.Architecture, release.SHA256, release.Signature, release.KeyID,
		release.ObjectKey, release.Size, release.CreatedBy).Scan(&release.CreatedAt)
	if err != nil {
		return updateDBError(err)
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO edge_update_audit(release_id,actor,action) VALUES ($1,$2,'publish')`, release.ID, release.CreatedBy); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *PostgresEdgeUpdateRepo) ListEdgeReleases(ctx context.Context) ([]domain.EdgeRelease, error) {
	rows := []domain.EdgeRelease{}
	err := r.db.SelectContext(ctx, &rows, `SELECT * FROM edge_agent_releases ORDER BY created_at DESC LIMIT 200`)
	return rows, err
}

func (r *PostgresEdgeUpdateRepo) GetEdgeRelease(ctx context.Context, id string) (*domain.EdgeRelease, error) {
	var row domain.EdgeRelease
	err := r.db.GetContext(ctx, &row, `SELECT * FROM edge_agent_releases WHERE id=$1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &row, err
}

func (r *PostgresEdgeUpdateRepo) GetEdgeUpdatePolicy(ctx context.Context, edgeID string) (string, error) {
	var mode string
	err := r.db.GetContext(ctx, &mode, `SELECT mode FROM edge_update_policies WHERE edge_id=$1`, edgeID)
	if errors.Is(err, sql.ErrNoRows) {
		return "manual", nil
	}
	return mode, err
}

func (r *PostgresEdgeUpdateRepo) SetEdgeUpdatePolicy(ctx context.Context, edgeID, mode, actor string) error {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id string
	if err = tx.GetContext(ctx, &id, `SELECT id FROM edges WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, edgeID); err != nil {
		return err
	}
	before := "manual"
	err = tx.GetContext(ctx, &before, `SELECT mode FROM edge_update_policies WHERE edge_id=$1`, edgeID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO edge_update_policies(edge_id,mode,updated_by) VALUES($1,$2,$3)
	 ON CONFLICT(edge_id) DO UPDATE SET mode=EXCLUDED.mode, updated_by=EXCLUDED.updated_by, updated_at=NOW()`, edgeID, mode, actor); err != nil {
		return err
	}
	detail, err := json.Marshal(map[string]string{"before": before, "after": mode})
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO edge_update_audit(edge_id,actor,action,details) VALUES($1,$2,'policy',$3)`, edgeID, actor, string(detail)); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *PostgresEdgeUpdateRepo) CreateEdgeUpdateJob(ctx context.Context, job *domain.EdgeUpdateJob) error {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id string
	if err = tx.GetContext(ctx, &id, `SELECT id FROM edges WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, job.EdgeID); err != nil {
		return err
	}
	// Auto selection is idempotent even across concurrent heartbeats/processes.
	if job.Trigger == "auto_idle" {
		var count int
		if err = tx.GetContext(ctx, &count, `SELECT COUNT(*) FROM edge_update_jobs WHERE edge_id=$1 AND release_id=$2`, job.EdgeID, job.ReleaseID); err != nil {
			return err
		}
		if count > 0 {
			return ErrConflict
		}
	}
	err = tx.QueryRowContext(ctx, `INSERT INTO edge_update_jobs(id,edge_id,release_id,version,trigger,requested_by,allow_downgrade)
	 VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING state,created_at,updated_at`, job.ID, job.EdgeID,
		job.ReleaseID, job.Version, job.Trigger, job.RequestedBy, job.AllowDowngrade).Scan(&job.State, &job.CreatedAt, &job.UpdatedAt)
	if err != nil {
		return updateDBError(err)
	}
	detail, err := json.Marshal(map[string]any{"request_id": job.ID, "trigger": job.Trigger, "allow_downgrade": job.AllowDowngrade})
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO edge_update_audit(edge_id,release_id,actor,action,details) VALUES($1,$2,$3,'request',$4)`, job.EdgeID, job.ReleaseID, job.RequestedBy, string(detail)); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *PostgresEdgeUpdateRepo) ListEdgeUpdateJobs(ctx context.Context, edgeID string) ([]domain.EdgeUpdateJob, error) {
	rows := []domain.EdgeUpdateJob{}
	err := r.db.SelectContext(ctx, &rows, `SELECT * FROM edge_update_jobs WHERE edge_id=$1 ORDER BY created_at DESC LIMIT 50`, edgeID)
	return rows, err
}

func (r *PostgresEdgeUpdateRepo) ReportEdgeUpdate(ctx context.Context, edgeID string, report domain.EdgeUpdateReport) error {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var job domain.EdgeUpdateJob
	err = tx.GetContext(ctx, &job, `SELECT * FROM edge_update_jobs WHERE id=$1 AND edge_id=$2 AND version=$3 FOR UPDATE`, report.RequestID, edgeID, report.Version)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if domain.EdgeUpdateTerminal(job.State) || (job.State == report.State && job.ErrorCode == report.ErrorCode) {
		return nil
	}
	if _, err = tx.ExecContext(ctx, `UPDATE edge_update_jobs SET state=$1,error_code=$2,updated_at=NOW() WHERE id=$3`, report.State, report.ErrorCode, job.ID); err != nil {
		return err
	}
	detail, err := json.Marshal(map[string]string{"request_id": job.ID, "before": job.State, "after": report.State, "error_code": report.ErrorCode})
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO edge_update_audit(edge_id,release_id,actor,action,details) VALUES($1,$2,$3,'report',$4)`, edgeID, job.ReleaseID, "edge:"+edgeID, string(detail)); err != nil {
		return fmt.Errorf("audit update: %w", err)
	}
	return tx.Commit()
}

var _ EdgeUpdateRepository = (*PostgresEdgeUpdateRepo)(nil)
