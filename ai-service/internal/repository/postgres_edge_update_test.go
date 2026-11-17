package repository

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"ai-service/internal/domain"
	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"
)

// Uses only an explicitly supplied disposable local database. Each run owns a
// fresh schema; no production connection or global tables are consulted.
func TestPostgresEdgeUpdates(t *testing.T) {
	dsn := os.Getenv("EDGE_UPDATE_TEST_DSN")
	if dsn == "" {
		t.Skip("set EDGE_UPDATE_TEST_DSN to a disposable PostgreSQL database")
	}
	db, err := sqlx.Connect("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	schema := "edge_updates_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err = db.Exec(`CREATE SCHEMA ` + schema); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(`DROP SCHEMA ` + schema + ` CASCADE`)
	// search_path is a connection parameter so concurrency uses the same schema.
	scoped, err := sqlx.Connect("postgres", dsn+" search_path="+schema)
	if err != nil {
		t.Fatal(err)
	}
	defer scoped.Close()
	if _, err = scoped.Exec(`CREATE TABLE edges(id UUID PRIMARY KEY,deleted_at TIMESTAMPTZ)`); err != nil {
		t.Fatal(err)
	}
	migration, err := os.ReadFile(filepath.Join("..", "..", "migrations", "037_edge_release_updates.sql"))
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if _, err = scoped.Exec(string(migration)); err != nil {
			t.Fatal(err)
		}
	}
	a, b := uuid.NewString(), uuid.NewString()
	if _, err = scoped.Exec(`INSERT INTO edges(id) VALUES($1),($2)`, a, b); err != nil {
		t.Fatal(err)
	}
	repo := NewPostgresEdgeUpdateRepo(scoped)
	ctx := context.Background()
	release := &domain.EdgeRelease{ID: uuid.NewString(), Version: "1.9.42", Fingerprint: "jetpack-6.2_test", Architecture: "arm64", SHA256: strings.Repeat("a", 64), Signature: "signature", KeyID: strings.Repeat("b", 64), ObjectKey: "edge-releases/test", Size: 10, CreatedBy: "admin"}
	if err = repo.CreateEdgeRelease(ctx, release); err != nil {
		t.Fatal(err)
	}
	if mode, err := repo.GetEdgeUpdatePolicy(ctx, a); err != nil || mode != "manual" {
		t.Fatalf("default policy %s: %v", mode, err)
	}
	if err = repo.SetEdgeUpdatePolicy(ctx, a, "auto_idle", "admin"); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	results := make(chan error, 8)
	jobs := make(chan domain.EdgeUpdateJob, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			job := domain.EdgeUpdateJob{ID: uuid.NewString(), EdgeID: a, ReleaseID: release.ID, Version: release.Version, Trigger: "manual", RequestedBy: "admin"}
			err := repo.CreateEdgeUpdateJob(ctx, &job)
			if err == nil {
				jobs <- job
			}
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	success := 0
	for err := range results {
		if err == nil {
			success++
		} else if !errors.Is(err, ErrConflict) {
			t.Fatal(err)
		}
	}
	if success != 1 {
		t.Fatalf("active jobs: %d", success)
	}
	job := <-jobs
	report := domain.EdgeUpdateReport{RequestID: job.ID, Version: job.Version, State: "succeeded"}
	if err = repo.ReportEdgeUpdate(ctx, b, report); err != nil {
		t.Fatal(err)
	}
	rows, err := repo.ListEdgeUpdateJobs(ctx, a)
	if err != nil || len(rows) != 1 || rows[0].State != "queued" {
		t.Fatal("cross-device report changed job")
	}
	report.Version = "1.9.40"
	if err = repo.ReportEdgeUpdate(ctx, a, report); err != nil {
		t.Fatal(err)
	}
	rows, err = repo.ListEdgeUpdateJobs(ctx, a)
	if err != nil || rows[0].State != "queued" {
		t.Fatal("wrong-version report changed job")
	}
	report.Version = job.Version
	report.State = "failed"
	report.ErrorCode = "verify_failed"
	if err = repo.ReportEdgeUpdate(ctx, a, report); err != nil {
		t.Fatal(err)
	}
	report.State = "succeeded"
	if err = repo.ReportEdgeUpdate(ctx, a, report); err != nil {
		t.Fatal(err)
	}
	rows, err = repo.ListEdgeUpdateJobs(ctx, a)
	if err != nil || rows[0].State != "failed" {
		t.Fatal("terminal state was rewritten")
	}
	retry := domain.EdgeUpdateJob{ID: uuid.NewString(), EdgeID: a, ReleaseID: release.ID, Version: release.Version, Trigger: "auto_idle", RequestedBy: "auto_idle"}
	if err = repo.CreateEdgeUpdateJob(ctx, &retry); !errors.Is(err, ErrConflict) {
		t.Fatalf("auto retried failed target: %v", err)
	}
	var audit int
	if err = scoped.Get(&audit, `SELECT COUNT(*) FROM edge_update_audit`); err != nil || audit != 4 {
		t.Fatal(fmt.Sprintf("audit count %d: %v", audit, err))
	}
}
