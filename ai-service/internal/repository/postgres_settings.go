package repository

import (
	"context"

	"ai-service/internal/domain"
	"github.com/jmoiron/sqlx"
)

type PostgresSettingsRepo struct{ db *sqlx.DB }

func NewPostgresSettingsRepo(db *sqlx.DB) *PostgresSettingsRepo {
	return &PostgresSettingsRepo{db: db}
}

func (r *PostgresSettingsRepo) ListSettings(ctx context.Context) ([]domain.Setting, error) {
	rows := []domain.Setting{}
	err := r.db.SelectContext(ctx, &rows, `SELECT key, value, secret, updated_by, updated_at FROM platform_settings ORDER BY key`)
	return rows, err
}

func (r *PostgresSettingsRepo) UpsertSetting(ctx context.Context, setting domain.Setting, audit domain.SettingAudit) error {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `INSERT INTO platform_settings(key, value, secret, updated_by, updated_at)
	 VALUES ($1, $2, $3, $4, now())
	 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, secret = EXCLUDED.secret,
	   updated_by = EXCLUDED.updated_by, updated_at = now()`,
		setting.Key, []byte(setting.Value), setting.Secret, setting.UpdatedBy); err != nil {
		return err
	}
	if err = insertSettingAudit(ctx, tx, audit); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *PostgresSettingsRepo) DeleteSetting(ctx context.Context, audit domain.SettingAudit) error {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `DELETE FROM platform_settings WHERE key = $1`, audit.Key); err != nil {
		return err
	}
	if err = insertSettingAudit(ctx, tx, audit); err != nil {
		return err
	}
	return tx.Commit()
}

func insertSettingAudit(ctx context.Context, tx *sqlx.Tx, audit domain.SettingAudit) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO platform_settings_audit(key, actor, action, secret, before_value, after_value)
	 VALUES ($1, $2, $3, $4, $5, $6)`, audit.Key, audit.Actor, audit.Action, audit.Secret, audit.Before, audit.After)
	return err
}
