package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/jmoiron/sqlx"
)

type postgresPackageRepo struct {
	db *sqlx.DB
}

func NewPostgresPackageRepo(db *sqlx.DB) PackageRepository {
	return &postgresPackageRepo{db: db}
}

func (r *postgresPackageRepo) ListPackages(ctx context.Context) ([]domain.PythonPackage, error) {
	var rows []domain.PythonPackage
	err := r.db.SelectContext(ctx, &rows,
		`SELECT * FROM python_package_registry ORDER BY name ASC`)
	return rows, err
}

func (r *postgresPackageRepo) GetPackage(ctx context.Context, name string) (*domain.PythonPackage, error) {
	var pkg domain.PythonPackage
	err := r.db.GetContext(ctx, &pkg,
		`SELECT * FROM python_package_registry WHERE name = $1`, name)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &pkg, err
}

func (r *postgresPackageRepo) UpsertPackage(ctx context.Context, pkg *domain.PythonPackage) error {
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO python_package_registry
		     (name, display_name, description, allowed, version_constraint, added_by)
		 VALUES ($1, $2, $3, $4, $5, $6)
		 ON CONFLICT (name) DO UPDATE
		     SET display_name       = $2,
		         description        = $3,
		         allowed            = $4,
		         version_constraint = $5,
		         updated_at         = NOW()`,
		pkg.Name, pkg.DisplayName, pkg.Description,
		pkg.Allowed, pkg.VersionConstraint, pkg.AddedBy)
	return err
}

func (r *postgresPackageRepo) DeletePackage(ctx context.Context, name string) error {
	_, err := r.db.ExecContext(ctx,
		`DELETE FROM python_package_registry WHERE name = $1`, name)
	return err
}

func (r *postgresPackageRepo) AllowlistMap(ctx context.Context) (map[string]bool, error) {
	var rows []struct {
		Name    string `db:"name"`
		Allowed bool   `db:"allowed"`
	}
	if err := r.db.SelectContext(ctx, &rows,
		`SELECT name, allowed FROM python_package_registry`); err != nil {
		return nil, err
	}
	m := make(map[string]bool, len(rows))
	for _, row := range rows {
		m[normPkgName(row.Name)] = row.Allowed
	}
	return m, nil
}

func (r *postgresPackageRepo) GetSettings(ctx context.Context) (map[string]string, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT key, value FROM python_package_settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m := map[string]string{}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		m[k] = v
	}
	return m, nil
}

func (r *postgresPackageRepo) UpsertSetting(ctx context.Context, key, value, updatedBy string) error {
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO python_package_settings (key, value, updated_by)
		 VALUES ($1, $2, $3)
		 ON CONFLICT (key) DO UPDATE SET value = $2, updated_by = $3, updated_at = NOW()`,
		key, value, updatedBy)
	return err
}

// normPkgName is PEP 503 canonicalisation: lowercase, collapse [-_.] to _.
func normPkgName(name string) string {
	return strings.ToLower(strings.NewReplacer("-", "_", ".", "_").Replace(name))
}
