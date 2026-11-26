package repository

import (
	"context"
	"encoding/json"
	"os"
	"testing"

	"ai-service/internal/domain"
	"github.com/jmoiron/sqlx"
)

// Integration test: runs only when AI_TEST_DATABASE_DSN points at a database that has every migration
// applied (including 040_platform_settings.sql), e.g.
//
//	AI_TEST_DATABASE_DSN="host=localhost port=55432 user=postgres password=test dbname=ai_db sslmode=disable"
//
// It uses its own setting key and removes its rows when done.
func TestSettingsRepositoryStoresAuditsAndRollsBack(t *testing.T) {
	dsn := os.Getenv("AI_TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("AI_TEST_DATABASE_DSN not set")
	}
	ctx := context.Background()
	db, err := sqlx.Connect("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	const key = "it.settings.repo"
	cleanup := func() {
		_, _ = db.Exec(`DELETE FROM platform_settings WHERE key = $1`, key)
		_, _ = db.Exec(`DELETE FROM platform_settings_audit WHERE key = $1`, key)
	}
	cleanup()
	t.Cleanup(cleanup)

	repo := NewPostgresSettingsRepo(db)
	before, after := "old", "new"
	value, _ := json.Marshal(after)
	if err := repo.UpsertSetting(ctx, domain.Setting{Key: key, Value: value, UpdatedBy: "admin-1"},
		domain.SettingAudit{Key: key, Actor: "admin-1", Action: "set", Before: &before, After: &after}); err != nil {
		t.Fatal(err)
	}
	// A second write replaces the value instead of failing on the primary key.
	value2, _ := json.Marshal("newer")
	if err := repo.UpsertSetting(ctx, domain.Setting{Key: key, Value: value2, UpdatedBy: "admin-2"},
		domain.SettingAudit{Key: key, Actor: "admin-2", Action: "set"}); err != nil {
		t.Fatal(err)
	}
	rows, err := repo.ListSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var found *domain.Setting
	for i := range rows {
		if rows[i].Key == key {
			found = &rows[i]
		}
	}
	if found == nil || string(found.Value) != `"newer"` || found.UpdatedBy != "admin-2" {
		t.Fatalf("stored row = %+v", found)
	}

	var audits int
	if err := db.GetContext(ctx, &audits, `SELECT count(*) FROM platform_settings_audit WHERE key = $1`, key); err != nil || audits != 2 {
		t.Fatalf("audit rows = %d, err = %v; want 2", audits, err)
	}

	// An audit row the database rejects must roll the setting change back with it.
	bad := domain.SettingAudit{Key: key, Actor: "admin-3", Action: "bogus"}
	value3, _ := json.Marshal("must-not-stick")
	if err := repo.UpsertSetting(ctx, domain.Setting{Key: key, Value: value3, UpdatedBy: "admin-3"}, bad); err == nil {
		t.Fatal("an invalid audit row was accepted")
	}
	var current string
	if err := db.GetContext(ctx, &current, `SELECT value::text FROM platform_settings WHERE key = $1`, key); err != nil || current != `"newer"` {
		t.Fatalf("value after a failed audit = %q, err = %v; the change must roll back", current, err)
	}

	if err := repo.DeleteSetting(ctx, domain.SettingAudit{Key: key, Actor: "admin-4", Action: "clear"}); err != nil {
		t.Fatal(err)
	}
	var remaining int
	if err := db.GetContext(ctx, &remaining, `SELECT count(*) FROM platform_settings WHERE key = $1`, key); err != nil || remaining != 0 {
		t.Fatalf("rows after clear = %d, err = %v", remaining, err)
	}
}
