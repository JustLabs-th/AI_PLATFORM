package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/jmoiron/sqlx"
)

type postgresProjectRepo struct{ db *sqlx.DB }

func NewPostgresProjectRepo(db *sqlx.DB) ProjectRepository {
	return &postgresProjectRepo{db: db}
}

func (r *postgresProjectRepo) Create(ctx context.Context, p *domain.Project) error {
	q := `INSERT INTO projects (id, project_key, name, description, status, task_type, department, department_id, created_by)
	      VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, '', $6, $7)
	      RETURNING id, created_at, updated_at`
	return r.db.QueryRowxContext(ctx, q,
		p.ProjectKey, p.Name, p.Description, p.Status, p.TaskType, p.DepartmentID, p.CreatedBy).
		Scan(&p.ID, &p.CreatedAt, &p.UpdatedAt)
}

func (r *postgresProjectRepo) GetByID(ctx context.Context, id string) (*domain.Project, error) {
	var p domain.Project
	err := r.db.GetContext(ctx, &p, `SELECT * FROM projects WHERE id=$1 AND deleted_at IS NULL`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &p, err
}

func (r *postgresProjectRepo) GetByKey(ctx context.Context, key string) (*domain.Project, error) {
	var p domain.Project
	err := r.db.GetContext(ctx, &p, `SELECT * FROM projects WHERE project_key=$1 AND deleted_at IS NULL`, key)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &p, err
}

func (r *postgresProjectRepo) List(ctx context.Context, userID string, isAdmin bool, status, deptID string, limit, offset int) ([]domain.Project, int, error) {
	// Access filter: admin sees all; others see only projects they are a member of
	var accessClause string
	args := []any{}

	if isAdmin {
		accessClause = "TRUE"
	} else {
		args = append(args, userID)
		accessClause = `id IN (SELECT project_id FROM project_members WHERE user_id = $1)`
	}

	where := "deleted_at IS NULL AND " + accessClause
	n := len(args)

	if status != "" {
		n++
		args = append(args, status)
		where += " AND status=$" + itoa(n)
	}

	if deptID != "" {
		n++
		args = append(args, deptID)
		where += " AND department_id=$" + itoa(n)
	}

	var total int
	if err := r.db.QueryRowxContext(ctx, "SELECT COUNT(*) FROM projects WHERE "+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	args = append(args, limit, offset)
	n = len(args)
	q := "SELECT * FROM projects WHERE " + where +
		" ORDER BY created_at DESC LIMIT $" + itoa(n-1) + " OFFSET $" + itoa(n)

	rows := []domain.Project{}
	err := r.db.SelectContext(ctx, &rows, q, args...)
	return rows, total, err
}

func (r *postgresProjectRepo) Update(ctx context.Context, p *domain.Project) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE projects SET name=$1, description=$2, status=$3, reject_reason=$4, task_type=$5, updated_at=NOW() WHERE id=$6`,
		p.Name, p.Description, p.Status, p.RejectReason, p.TaskType, p.ID)
	return err
}

func (r *postgresProjectRepo) Delete(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `UPDATE projects SET deleted_at=NOW() WHERE id=$1`, id)
	return err
}

func (r *postgresProjectRepo) AddMember(ctx context.Context, m *domain.ProjectMember) error {
	q := `INSERT INTO project_members (project_id, user_id, role, invited_by)
	      VALUES ($1, $2, $3, $4)
	      ON CONFLICT (project_id, user_id) DO UPDATE SET role=EXCLUDED.role, updated_at=NOW()
	      RETURNING id, created_at, updated_at`
	return r.db.QueryRowxContext(ctx, q, m.ProjectID, m.UserID, m.Role, m.InvitedBy).
		Scan(&m.ID, &m.CreatedAt, &m.UpdatedAt)
}

func (r *postgresProjectRepo) GetMember(ctx context.Context, projectID, userID string) (*domain.ProjectMember, error) {
	var m domain.ProjectMember
	err := r.db.GetContext(ctx, &m,
		`SELECT * FROM project_members WHERE project_id=$1 AND user_id=$2`, projectID, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &m, err
}

func (r *postgresProjectRepo) ListMembers(ctx context.Context, projectID string) ([]domain.ProjectMember, error) {
	rows := []domain.ProjectMember{}
	err := r.db.SelectContext(ctx, &rows,
		`SELECT pm.*, u.employee_id, u.name AS user_name
		 FROM project_members pm
		 JOIN users u ON u.id = pm.user_id
		 WHERE pm.project_id=$1
		 ORDER BY CASE pm.role WHEN 'owner' THEN 0 ELSE 1 END, pm.created_at ASC`, projectID)
	return rows, err
}

func (r *postgresProjectRepo) CountOwners(ctx context.Context, projectID string) (int, error) {
	var n int
	err := r.db.GetContext(ctx, &n,
		`SELECT COUNT(*) FROM project_members WHERE project_id=$1 AND role='owner'`, projectID)
	return n, err
}

func (r *postgresProjectRepo) GetUserIDByEmployeeID(ctx context.Context, employeeID string) (string, error) {
	var userID string
	err := r.db.GetContext(ctx, &userID,
		`SELECT id FROM users WHERE employee_id=$1 AND is_active=true`, employeeID)
	return userID, err
}

func (r *postgresProjectRepo) UpdateMemberRole(ctx context.Context, projectID, userID, role string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE project_members SET role=$1, updated_at=NOW() WHERE project_id=$2 AND user_id=$3`,
		role, projectID, userID)
	return err
}

func (r *postgresProjectRepo) RemoveMember(ctx context.Context, projectID, userID string) error {
	_, err := r.db.ExecContext(ctx,
		`DELETE FROM project_members WHERE project_id=$1 AND user_id=$2`, projectID, userID)
	return err
}

func itoa(n int) string {
	return fmt.Sprintf("%d", n)
}
