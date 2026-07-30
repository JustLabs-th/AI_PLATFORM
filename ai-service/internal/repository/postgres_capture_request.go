package repository

import (
	"ai-service/internal/domain"
	"context"
	"time"

	"github.com/jmoiron/sqlx"
)

type postgresCaptureRequestRepo struct {
	db *sqlx.DB
}

func NewPostgresCaptureRequestRepo(db *sqlx.DB) CaptureRequestRepository {
	return &postgresCaptureRequestRepo{db: db}
}

func (r *postgresCaptureRequestRepo) Create(ctx context.Context, cr *domain.CaptureRequest) error {
	q := `INSERT INTO capture_requests
		(project_id, edge_id, camera_id, camera_source, dataset_id, kind, status, requested_by, expires_at)
		VALUES (:project_id, :edge_id, :camera_id, :camera_source, :dataset_id, :kind, :status, :requested_by, :expires_at)
		RETURNING id, created_at, updated_at`
	rows, err := r.db.NamedQueryContext(ctx, q, cr)
	if err != nil {
		return err
	}
	defer rows.Close()
	if rows.Next() {
		return rows.Scan(&cr.ID, &cr.CreatedAt, &cr.UpdatedAt)
	}
	return nil
}

func (r *postgresCaptureRequestRepo) GetByID(ctx context.Context, id string) (*domain.CaptureRequest, error) {
	var cr domain.CaptureRequest
	err := r.db.GetContext(ctx, &cr, `SELECT * FROM capture_requests WHERE id=$1`, id)
	if err != nil {
		return nil, handleNotFound(err)
	}
	return &cr, nil
}

func (r *postgresCaptureRequestRepo) ClaimNextPending(ctx context.Context, edgeID string, now time.Time) (*domain.CaptureRequest, error) {
	var cr domain.CaptureRequest
	q := `UPDATE capture_requests SET status='in_progress', updated_at=NOW()
		WHERE id = (
			SELECT id FROM capture_requests
			WHERE edge_id=$1 AND status='pending' AND expires_at > $2
			ORDER BY created_at ASC
			FOR UPDATE SKIP LOCKED
			LIMIT 1
		)
		RETURNING *`
	err := r.db.GetContext(ctx, &cr, q, edgeID, now)
	if err != nil {
		return nil, handleNotFound(err)
	}
	return &cr, nil
}

func (r *postgresCaptureRequestRepo) MarkSucceededImage(ctx context.Context, id, imageID string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE capture_requests SET status='succeeded', result_image_id=$1, updated_at=NOW() WHERE id=$2`,
		imageID, id)
	return err
}

func (r *postgresCaptureRequestRepo) MarkSucceededSnapshot(ctx context.Context, id, storageKey string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE capture_requests SET status='succeeded', result_storage_key=$1, updated_at=NOW() WHERE id=$2`,
		storageKey, id)
	return err
}

func (r *postgresCaptureRequestRepo) MarkFailed(ctx context.Context, id, code, message string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE capture_requests SET status='failed', error_code=$1, error_message=$2, updated_at=NOW() WHERE id=$3`,
		code, message, id)
	return err
}

func (r *postgresCaptureRequestRepo) MarkTimeoutIfExpired(ctx context.Context, id string, now time.Time) (*domain.CaptureRequest, error) {
	var cr domain.CaptureRequest
	q := `UPDATE capture_requests SET status='timeout', updated_at=NOW()
		WHERE id=$1 AND status IN ('pending','in_progress') AND expires_at <= $2
		RETURNING *`
	err := r.db.GetContext(ctx, &cr, q, id, now)
	if err != nil {
		if handleNotFound(err) == nil {
			// not eligible for timeout — return the row as-is
			return r.GetByID(ctx, id)
		}
		return nil, err
	}
	return &cr, nil
}
