package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"errors"

	"github.com/jmoiron/sqlx"
)

type postgresDeptRepo struct{ db *sqlx.DB }

func NewPostgresDeptRepo(db *sqlx.DB) DepartmentRepository {
	return &postgresDeptRepo{db: db}
}

func (r *postgresDeptRepo) Create(ctx context.Context, d *domain.Department) error {
	return r.db.QueryRowxContext(ctx,
		`INSERT INTO departments (name, description) VALUES ($1, $2) RETURNING id, created_at`,
		d.Name, d.Description,
	).Scan(&d.ID, &d.CreatedAt)
}

func (r *postgresDeptRepo) List(ctx context.Context) ([]domain.Department, error) {
	var rows []domain.Department
	err := r.db.SelectContext(ctx, &rows, `SELECT * FROM departments ORDER BY name`)
	return rows, err
}

func (r *postgresDeptRepo) GetByID(ctx context.Context, id string) (*domain.Department, error) {
	var d domain.Department
	err := r.db.GetContext(ctx, &d, `SELECT * FROM departments WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &d, err
}

func (r *postgresDeptRepo) Delete(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM departments WHERE id = $1`, id)
	return err
}
