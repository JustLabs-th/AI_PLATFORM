package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/jmoiron/sqlx"
)

type postgresAuthRepo struct{ db *sqlx.DB }

func NewPostgresAuthRepo(db *sqlx.DB) AuthRepository {
	return &postgresAuthRepo{db: db}
}

func (r *postgresAuthRepo) GetUserByEmployeeID(ctx context.Context, employeeID string) (*domain.User, error) {
	var u domain.User
	err := r.db.GetContext(ctx, &u,
		`SELECT * FROM users WHERE employee_id=$1 AND is_active=TRUE`, employeeID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &u, err
}

func (r *postgresAuthRepo) GetUserByID(ctx context.Context, id string) (*domain.User, error) {
	var u domain.User
	err := r.db.GetContext(ctx, &u, `SELECT * FROM users WHERE id=$1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &u, err
}

func (r *postgresAuthRepo) GetUserBySSOSubject(ctx context.Context, subject string) (*domain.User, error) {
	var u domain.User
	err := r.db.GetContext(ctx, &u, `SELECT * FROM users WHERE sso_subject=$1`, subject)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &u, nil
}

func (r *postgresAuthRepo) BindSSOSubject(ctx context.Context, userID, subject string) (bool, error) {
	res, err := r.db.ExecContext(ctx,
		`UPDATE users SET sso_subject=$2, updated_at=NOW() WHERE id=$1 AND sso_subject IS NULL`,
		userID, subject)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

func (r *postgresAuthRepo) ListUsers(ctx context.Context, limit, offset int) ([]domain.User, int, error) {
	var total int
	if err := r.db.QueryRowxContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows := []domain.User{}
	err := r.db.SelectContext(ctx, &rows,
		`SELECT * FROM users ORDER BY created_at DESC LIMIT $1 OFFSET $2`, limit, offset)
	return rows, total, err
}

func (r *postgresAuthRepo) CreateUser(ctx context.Context, u *domain.User) error {
	return r.db.QueryRowxContext(ctx,
		`INSERT INTO users (employee_id, name, password_hash, is_system_admin, is_active)
		 VALUES ($1, $2, $3, $4, TRUE)
		 RETURNING id, is_active, created_at, updated_at`,
		u.EmployeeID, u.Name, u.PasswordHash, u.IsAdmin).
		Scan(&u.ID, &u.IsActive, &u.CreatedAt, &u.UpdatedAt)
}

func (r *postgresAuthRepo) UpdateUser(ctx context.Context, u *domain.User) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE users SET name=$1, is_system_admin=$2, password_hash=$3, updated_at=NOW() WHERE id=$4`,
		u.Name, u.IsAdmin, u.PasswordHash, u.ID)
	return err
}

func (r *postgresAuthRepo) DeactivateUser(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE users SET is_active=FALSE, updated_at=NOW() WHERE id=$1`, id)
	return err
}

func (r *postgresAuthRepo) RecordLoginFailure(ctx context.Context, userID string) error {
	_, err := r.db.ExecContext(ctx, `
		UPDATE users
		SET failed_login_attempts = failed_login_attempts + 1,
			locked_until = CASE
				WHEN failed_login_attempts + 1 >= 15 THEN NOW() + INTERVAL '15 minutes'
				WHEN failed_login_attempts + 1 >= 10 THEN NOW() + INTERVAL '5 minutes'
				WHEN failed_login_attempts + 1 >= 5 THEN NOW() + INTERVAL '1 minute'
				ELSE locked_until
			END,
			updated_at = NOW()
		WHERE id = $1`, userID)
	return err
}

func (r *postgresAuthRepo) ResetLoginFailures(ctx context.Context, userID string) error {
	_, err := r.db.ExecContext(ctx, `
		UPDATE users
		SET failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
		WHERE id = $1`, userID)
	return err
}

func (r *postgresAuthRepo) CountAdmins(ctx context.Context) (int, error) {
	var n int
	err := r.db.QueryRowxContext(ctx,
		`SELECT COUNT(*) FROM users WHERE is_system_admin=TRUE AND is_active=TRUE`).Scan(&n)
	return n, err
}

func (r *postgresAuthRepo) SaveRefreshToken(ctx context.Context, userID, tokenHash string, ttlSeconds int) error {
	exp := time.Now().Add(time.Duration(ttlSeconds) * time.Second)
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
		userID, tokenHash, exp)
	return err
}

func (r *postgresAuthRepo) GetRefreshToken(ctx context.Context, tokenHash string) (string, error) {
	var userID string
	err := r.db.QueryRowxContext(ctx,
		`SELECT user_id FROM refresh_tokens
		 WHERE token_hash=$1 AND revoked=FALSE AND expires_at > NOW()`,
		tokenHash).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("refresh token not found or expired")
	}
	return userID, err
}

func (r *postgresAuthRepo) RevokeRefreshToken(ctx context.Context, tokenHash string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE refresh_tokens SET revoked=TRUE WHERE token_hash=$1`, tokenHash)
	return err
}
