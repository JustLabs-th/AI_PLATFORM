package repository

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"

	"ai-service/internal/domain"
)

// Uses only an explicitly supplied disposable local database; each run owns a fresh schema.
func TestPostgresSSOSubjectBinding(t *testing.T) {
	dsn := os.Getenv("AUTH_SSO_TEST_DSN")
	if dsn == "" {
		t.Skip("set AUTH_SSO_TEST_DSN to a disposable PostgreSQL database")
	}
	admin, err := sqlx.Connect("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	schema := "auth_sso_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err = admin.Exec(`CREATE SCHEMA ` + schema); err != nil {
		t.Fatal(err)
	}
	defer admin.Exec(`DROP SCHEMA ` + schema + ` CASCADE`)
	db, err := sqlx.Connect("postgres", dsn+" search_path="+schema)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	// users as left by migrations 007/010/034 (their other tables are irrelevant here).
	if _, err = db.Exec(`CREATE TABLE users (
		id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
		employee_id VARCHAR NOT NULL UNIQUE, name VARCHAR NOT NULL, password_hash VARCHAR NOT NULL,
		is_system_admin BOOLEAN NOT NULL DEFAULT FALSE, is_active BOOLEAN NOT NULL DEFAULT TRUE,
		created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		department_id UUID, failed_login_attempts INTEGER NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ)`); err != nil {
		t.Fatal(err)
	}
	migration, err := os.ReadFile(filepath.Join("..", "..", "migrations", "038_user_sso_subject.sql"))
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ { // forward-only migrations must be re-runnable
		if _, err = db.Exec(string(migration)); err != nil {
			t.Fatalf("migration run %d: %v", i+1, err)
		}
	}

	repo := NewPostgresAuthRepo(db)
	ctx := context.Background()
	a := &domain.User{EmployeeID: "015298", Name: "A", PasswordHash: "x"}
	b := &domain.User{EmployeeID: "015299", Name: "B", PasswordHash: "x"}
	for _, u := range []*domain.User{a, b} {
		if err = repo.CreateUser(ctx, u); err != nil {
			t.Fatal(err)
		}
	}

	if u, err := repo.GetUserBySSOSubject(ctx, "sub-a"); err != nil || u != nil {
		t.Fatalf("unbound subject: user=%v err=%v", u, err)
	}
	if bound, err := repo.BindSSOSubject(ctx, a.ID, "sub-a"); err != nil || !bound {
		t.Fatalf("first bind: bound=%v err=%v", bound, err)
	}
	if u, err := repo.GetUserBySSOSubject(ctx, "sub-a"); err != nil || u == nil || u.ID != a.ID {
		t.Fatalf("lookup after bind: user=%v err=%v", u, err)
	}
	// A bound user is never rebound, not even to a different subject.
	if bound, err := repo.BindSSOSubject(ctx, a.ID, "sub-other"); err != nil || bound {
		t.Fatalf("rebind must be a no-op: bound=%v err=%v", bound, err)
	}
	if u, _ := repo.GetUserBySSOSubject(ctx, "sub-a"); u == nil || u.ID != a.ID {
		t.Fatal("original binding changed")
	}
	// One subject cannot belong to two people.
	if bound, err := repo.BindSSOSubject(ctx, b.ID, "sub-a"); err == nil || bound {
		t.Fatalf("duplicate subject must be rejected: bound=%v err=%v", bound, err)
	}
	// The subject is not part of the API shape and the column rejects empty values.
	if _, err = db.Exec(`UPDATE users SET sso_subject='' WHERE id=$1`, b.ID); err == nil {
		t.Fatal("empty sso_subject must violate the CHECK constraint")
	}
	// Inactive users stay visible so the usecase can refuse them explicitly.
	if err = repo.DeactivateUser(ctx, a.ID); err != nil {
		t.Fatal(err)
	}
	if u, err := repo.GetUserBySSOSubject(ctx, "sub-a"); err != nil || u == nil || u.IsActive {
		t.Fatalf("inactive user lookup: user=%v err=%v", u, err)
	}
}
