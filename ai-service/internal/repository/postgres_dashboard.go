package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"errors"

	"github.com/jmoiron/sqlx"
)

type postgresDashboardRepo struct{ db *sqlx.DB }

func NewPostgresDashboardRepo(db *sqlx.DB) DashboardRepository {
	return &postgresDashboardRepo{db: db}
}

func (r *postgresDashboardRepo) CreateDashboard(ctx context.Context, d *domain.ProjectDashboard) error {
	return r.db.QueryRowxContext(ctx, `
		INSERT INTO project_dashboards(project_id,name,description,definition,created_by,updated_by)
		VALUES($1,$2,$3,$4,$5,$5)
		RETURNING id,created_at,updated_at`, d.ProjectID, d.Name, d.Description, d.Definition, d.CreatedBy).
		Scan(&d.ID, &d.CreatedAt, &d.UpdatedAt)
}

func (r *postgresDashboardRepo) GetDashboard(ctx context.Context, projectID, id string) (*domain.ProjectDashboard, error) {
	var d domain.ProjectDashboard
	err := r.db.GetContext(ctx, &d, `SELECT * FROM project_dashboards WHERE project_id=$1 AND id=$2`, projectID, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &d, err
}

func (r *postgresDashboardRepo) ListDashboards(ctx context.Context, projectID string) ([]domain.ProjectDashboard, error) {
	var out []domain.ProjectDashboard
	err := r.db.SelectContext(ctx, &out, `SELECT * FROM project_dashboards WHERE project_id=$1 ORDER BY updated_at DESC`, projectID)
	return out, err
}

func (r *postgresDashboardRepo) UpdateDashboard(ctx context.Context, d *domain.ProjectDashboard) error {
	return r.db.QueryRowxContext(ctx, `UPDATE project_dashboards SET name=$3,description=$4,definition=$5,updated_by=$6,updated_at=NOW()
		WHERE project_id=$1 AND id=$2 RETURNING updated_at`, d.ProjectID, d.ID, d.Name, d.Description, d.Definition, d.UpdatedBy).Scan(&d.UpdatedAt)
}

func (r *postgresDashboardRepo) DeleteDashboard(ctx context.Context, projectID, id string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM project_dashboards WHERE project_id=$1 AND id=$2`, projectID, id)
	return err
}
