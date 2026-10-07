package http

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"ai-service/internal/hub"
	"ai-service/internal/repository"
	modeluc "ai-service/internal/usecase/model"

	"github.com/danielgtaylor/huma/v2/humatest"
	"github.com/go-chi/chi/v5"
	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)

// TestWorkerJobLifecycleOverHTTP drives the real worker routes, use case and
// Postgres SQL through one job's life: lost pull response, dropped job, lease
// expiry and requeue, renewal, completion and a retried completion. Needs a
// migrated, disposable database in AI_SERVICE_TEST_DATABASE_URL.
func TestWorkerJobLifecycleOverHTTP(t *testing.T) {
	dsn := os.Getenv("AI_SERVICE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("AI_SERVICE_TEST_DATABASE_URL not set")
	}
	db := sqlx.MustConnect("postgres", dsn)
	defer db.Close()
	ctx := context.Background()

	old := serviceToken
	serviceToken = "test-service-token"
	defer func() { serviceToken = old }()

	uc := modeluc.New(repository.NewPostgresModelRepo(db))
	router := chi.NewMux()
	_, api := humatest.New(t)
	NewWorkerHandler(api, router, uc, nil, nil, nil, "media-bucket", hub.New(), nil, func(*http.Request) bool { return true })

	call := func(path string, body any) map[string]any {
		t.Helper()
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
		req.Header.Set("Authorization", "Bearer test-service-token")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s -> %d %s", path, rec.Code, rec.Body.String())
		}
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out
	}
	jobIDs := func(resp map[string]any) []string {
		var ids []string
		for _, j := range resp["jobs"].([]any) {
			ids = append(ids, j.(map[string]any)["jobId"].(string))
		}
		return ids
	}
	status := func(id string) (string, int) {
		var row struct {
			Status   string `db:"status"`
			Attempts int    `db:"attempts"`
		}
		if err := db.Get(&row, `SELECT status, attempts FROM training_jobs WHERE id = $1`, id); err != nil {
			t.Fatal(err)
		}
		return row.Status, row.Attempts
	}

	jobType := "train_detect"
	// Isolate from other queued train_detect rows in a shared test DB.
	db.MustExec(`UPDATE training_jobs SET status = 'failed' WHERE status = 'queued' AND job_type = $1`, jobType)
	var project, job string
	db.Get(&project, `INSERT INTO projects (project_key, name, created_by) VALUES ('http-'||gen_random_uuid(), 'http', gen_random_uuid()) RETURNING id`)
	db.Get(&job, `INSERT INTO training_jobs (project_id, job_type, payload) VALUES ($1, $2, '{}') RETURNING id`, project, jobType)

	worker := call("/v1/workers/register", map[string]string{"workerKey": "it-" + time.Now().Format("150405.000000"), "workerType": "training"})["workerId"].(string)
	pull := func(req string) []string {
		return jobIDs(call("/v1/workers/"+worker+"/jobs/pull", map[string]any{"maxJobs": 1, "supportedJobTypes": []string{jobType}, "requestId": req}))
	}

	// 1. The first pull's response is "lost"; the worker retries with the same request id.
	if got := pull("req-A"); len(got) != 1 || got[0] != job {
		t.Fatalf("first pull = %v", got)
	}
	if got := pull("req-A"); len(got) != 1 || got[0] != job {
		t.Fatalf("retried pull did not replay the claim: %v", got)
	}
	if got := pull("req-B"); len(got) != 0 {
		t.Fatalf("a new pull claimed again: %v", got)
	}

	// 2. The worker restarts and no longer reports the job: its lease is not renewed.
	call("/v1/workers/"+worker+"/heartbeat", map[string]any{"status": "idle", "runningJobIds": []string{}})
	db.MustExec(`UPDATE training_jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, job)
	// (A shared test DB may hold other expired rows; only this job's state is asserted.)
	if _, _, err := uc.SweepExpiredLeases(ctx); err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if st, attempts := status(job); st != "queued" || attempts != 1 {
		t.Fatalf("after sweep: %s attempts=%d", st, attempts)
	}

	// 3. Claimed again; a heartbeat that reports it keeps it alive past the old expiry.
	if got := pull("req-C"); len(got) != 1 || got[0] != job {
		t.Fatalf("re-claim = %v", got)
	}
	call("/v1/workers/"+worker+"/heartbeat", map[string]any{"status": "busy", "runningJobIds": []string{job}})
	if _, _, err := uc.SweepExpiredLeases(ctx); err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if st, attempts := status(job); st != "running" || attempts != 2 {
		t.Fatalf("after re-claim: %s attempts=%d", st, attempts)
	}

	// 4. Completion, then the worker retries /complete: one model version, ONNX key kept.
	complete := map[string]any{
		"status": "success",
		"artifacts": []map[string]string{
			{"name": "best.pt", "storageKey": "models/" + job + "/best.pt"},
			{"name": "best.onnx", "storageKey": "models/" + job + "/best.onnx"},
		},
		"resultJson": map[string]any{"output_metadata": map[string]any{"class_names": []string{"screw"}}},
	}
	if out := call("/v1/jobs/"+job+"/complete", complete); out["duplicate"] != nil {
		t.Fatalf("first completion flagged duplicate: %v", out)
	}
	if out := call("/v1/jobs/"+job+"/complete", complete); out["duplicate"] != "1" {
		t.Fatalf("retried completion not treated as duplicate: %v", out)
	}
	var versions int
	var onnx *string
	db.Get(&versions, `SELECT COUNT(*) FROM model_versions WHERE job_id = $1`, job)
	db.Get(&onnx, `SELECT onnx_key FROM model_versions WHERE job_id = $1`, job)
	if versions != 1 || onnx == nil {
		t.Fatalf("versions=%d onnx=%v", versions, onnx)
	}

	// 5. A late failure report or progress must not reopen or flip the finished job.
	call("/v1/jobs/"+job+"/complete", map[string]any{"status": "failed", "error": "late"})
	call("/v1/jobs/"+job+"/progress", map[string]any{"progress": 10, "message": "late"})
	if st, _ := status(job); st != "completed" {
		t.Fatalf("finished job changed to %s", st)
	}
}
