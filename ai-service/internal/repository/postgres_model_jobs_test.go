package repository

import (
	"context"
	"os"
	"testing"
	"time"

	"ai-service/internal/domain"

	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)

// These tests run the real job-lifecycle SQL. They need a migrated, disposable
// Postgres: AI_SERVICE_TEST_DATABASE_URL=postgres://... go test ./internal/repository/
func jobsTestDB(t *testing.T) (*sqlx.DB, *postgresModelRepo, string) {
	t.Helper()
	dsn := os.Getenv("AI_SERVICE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("AI_SERVICE_TEST_DATABASE_URL not set")
	}
	db := sqlx.MustConnect("postgres", dsn)
	t.Cleanup(func() { db.Close() })
	var projectID string
	if err := db.Get(&projectID,
		`INSERT INTO projects (project_key, name, created_by) VALUES ('jobs-'||gen_random_uuid(), 'jobs test', gen_random_uuid()) RETURNING id`); err != nil {
		t.Fatalf("seed project (needs FK checks relaxed for created_by, or a users row): %v", err)
	}
	return db, &postgresModelRepo{db: db}, projectID
}

// uniqueType isolates each run: claims pick the oldest queued job of a type
// across the whole table, so a fixed type would pick up earlier runs' leftovers.
func uniqueType(base string) string {
	return base + "_" + time.Now().Format("150405.000000000")
}

func newWorker(t *testing.T, r *postgresModelRepo, key string) string {
	t.Helper()
	w := &domain.Worker{WorkerKey: key + time.Now().Format("150405.000000000"), WorkerType: "training"}
	if err := r.RegisterWorker(context.Background(), w); err != nil {
		t.Fatal(err)
	}
	return w.ID
}

func newJob(t *testing.T, r *postgresModelRepo, projectID, jobType string) string {
	t.Helper()
	payload := []byte(`{}`)
	j := &domain.TrainingJob{ProjectID: projectID, JobType: jobType, Payload: &payload}
	if err := r.CreateJob(context.Background(), j); err != nil {
		t.Fatal(err)
	}
	return j.ID
}

func jobStatus(t *testing.T, db *sqlx.DB, id string) (status string, attempts int, hasLease bool) {
	t.Helper()
	var row struct {
		Status   string     `db:"status"`
		Attempts int        `db:"attempts"`
		Lease    *time.Time `db:"lease_expires_at"`
	}
	if err := db.Get(&row, `SELECT status, attempts, lease_expires_at FROM training_jobs WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	return row.Status, row.Attempts, row.Lease != nil
}

func expireLease(t *testing.T, db *sqlx.DB, id string) {
	t.Helper()
	db.MustExec(`UPDATE training_jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, id)
}

func TestClaimIsLeasedAndARetriedPullReplaysTheSameJobs(t *testing.T) {
	db, r, project := jobsTestDB(t)
	ctx := context.Background()
	claimType := uniqueType("zz_claim")
	worker := newWorker(t, r, "claim")
	a := newJob(t, r, project, claimType)
	newJob(t, r, project, claimType)

	first, err := r.ClaimNextJobs(ctx, worker, "req-1", []string{claimType}, 1, time.Minute)
	if err != nil || len(first) != 1 || first[0].ID != a {
		t.Fatalf("first claim = %+v, %v", first, err)
	}
	if st, attempts, lease := jobStatus(t, db, a); st != "running" || attempts != 1 || !lease {
		t.Fatalf("claimed job: %s attempts=%d lease=%v", st, attempts, lease)
	}
	// Same request id (the response was lost and the worker retried): same job, nothing new claimed.
	again, err := r.ClaimNextJobs(ctx, worker, "req-1", []string{claimType}, 1, time.Minute)
	if err != nil || len(again) != 1 || again[0].ID != a {
		t.Fatalf("replay = %+v, %v", again, err)
	}
	var queued int
	db.Get(&queued, `SELECT COUNT(*) FROM training_jobs WHERE project_id = $1 AND status = 'queued'`, project)
	if queued != 1 {
		t.Fatalf("replay claimed another job: %d still queued, want 1", queued)
	}
}

func TestRenewOnlyReportedJobsAndSweepPrimitives(t *testing.T) {
	db, r, project := jobsTestDB(t)
	ctx := context.Background()
	renewType := uniqueType("zz_renew")
	worker := newWorker(t, r, "renew")
	kept := newJob(t, r, project, renewType)
	dropped := newJob(t, r, project, renewType)
	if _, err := r.ClaimNextJobs(ctx, worker, "", []string{renewType}, 2, time.Minute); err != nil {
		t.Fatal(err)
	}
	expireLease(t, db, kept)
	expireLease(t, db, dropped)
	// The worker reports only `kept` as running.
	if err := r.RenewJobLeases(ctx, worker, []string{kept}, false, time.Minute); err != nil {
		t.Fatal(err)
	}
	expired, err := r.ListExpiredJobLeases(ctx, 100)
	if err != nil {
		t.Fatal(err)
	}
	ids := map[string]bool{}
	for _, j := range expired {
		ids[j.ID] = true
	}
	if ids[kept] || !ids[dropped] {
		t.Fatalf("expired = %v; want only the unreported job", ids)
	}
	if ok, err := r.RequeueExpiredJob(ctx, dropped, "requeued: test"); err != nil || !ok {
		t.Fatalf("requeue = %v %v", ok, err)
	}
	if st, _, lease := jobStatus(t, db, dropped); st != "queued" || lease {
		t.Fatalf("requeued job: %s lease=%v", st, lease)
	}
	// A live lease is never requeued or closed.
	if ok, _ := r.RequeueExpiredJob(ctx, kept, "x"); ok {
		t.Fatal("requeued a job with a live lease")
	}
	if ok, _ := r.CloseExpiredJob(ctx, kept, "x"); ok {
		t.Fatal("closed a job with a live lease")
	}
}

func TestProgressNeverChangesStatusAndTerminalTransitionsAreOneShot(t *testing.T) {
	db, r, project := jobsTestDB(t)
	ctx := context.Background()
	terminalType := uniqueType("zz_terminal")
	worker := newWorker(t, r, "terminal")
	id := newJob(t, r, project, terminalType)
	if _, err := r.ClaimNextJobs(ctx, worker, "", []string{terminalType}, 1, time.Minute); err != nil {
		t.Fatal(err)
	}
	if err := r.CancelJob(ctx, id); err != nil {
		t.Fatal(err)
	}
	// A progress report after the user cancelled must not undo the cancel.
	if held, err := r.UpdateJobProgress(ctx, id, 40, "epoch 4", nil, time.Minute); err != nil || !held {
		t.Fatalf("progress = %v %v", held, err)
	}
	if st, _, _ := jobStatus(t, db, id); st != "cancelling" {
		t.Fatalf("progress turned cancelling into %s", st)
	}
	if ok, err := r.FailJob(ctx, id, "cancelled"); err != nil || !ok {
		t.Fatalf("fail = %v %v", ok, err)
	}
	if st, _, lease := jobStatus(t, db, id); st != "cancelled" || lease {
		t.Fatalf("cancelling + fail = %s lease=%v, want cancelled", st, lease)
	}
	// Terminal now: nothing moves it again.
	if ok, _ := r.CompleteJob(ctx, id, nil, nil); ok {
		t.Fatal("completed a cancelled job")
	}
	if ok, _ := r.FailJob(ctx, id, "late"); ok {
		t.Fatal("failed a cancelled job")
	}
	if held, _ := r.UpdateJobProgress(ctx, id, 90, "late", nil, time.Minute); held {
		t.Fatal("progress accepted for a terminal job")
	}
}

func TestCompleteWithVersionIsIdempotentNumbersPerProjectAndKeepsOnnx(t *testing.T) {
	db, r, project := jobsTestDB(t)
	ctx := context.Background()
	versionType := uniqueType("zz_version")
	worker := newWorker(t, r, "version")
	first := newJob(t, r, project, versionType)
	second := newJob(t, r, project, versionType)
	if _, err := r.ClaimNextJobs(ctx, worker, "", []string{versionType}, 2, time.Minute); err != nil {
		t.Fatal(err)
	}
	mk := func(job string) *domain.ModelVersion {
		pt, onnx, bucket := "models/"+job+"/best.pt", "models/"+job+"/best.onnx", "media-bucket"
		return &domain.ModelVersion{JobID: &job, ProjectID: project, StorageKey: &pt, OnnxKey: &onnx, StorageBucket: &bucket, TaskType: "detect", OutputMetadata: domain.RawJSON(`{"class_names":["a"]}`)}
	}
	mv1 := mk(first)
	if ok, err := r.CompleteJobWithVersion(ctx, first, nil, []byte(`{"mAP50":0.5}`), mv1); err != nil || !ok || mv1.VersionNum != 1 {
		t.Fatalf("first completion = %v %v v%d", ok, err, mv1.VersionNum)
	}
	// The worker retries /complete (its response was lost): no second version.
	if ok, err := r.CompleteJobWithVersion(ctx, first, nil, nil, mk(first)); err != nil || ok {
		t.Fatalf("retried completion = %v %v, want a no-op", ok, err)
	}
	mv2 := mk(second)
	if ok, err := r.CompleteJobWithVersion(ctx, second, nil, nil, mv2); err != nil || !ok || mv2.VersionNum != 2 {
		t.Fatalf("second job = %v %v v%d", ok, err, mv2.VersionNum)
	}
	var count int
	db.Get(&count, `SELECT COUNT(*) FROM model_versions WHERE project_id = $1`, project)
	if count != 2 {
		t.Fatalf("versions = %d, want 2", count)
	}
	var onnx *string
	db.Get(&onnx, `SELECT onnx_key FROM model_versions WHERE id = $1`, mv1.ID)
	if onnx == nil || *onnx != "models/"+first+"/best.onnx" {
		t.Fatalf("onnx_key not persisted: %v", onnx)
	}
}
