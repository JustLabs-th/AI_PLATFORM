package http

import (
	"ai-service/internal/domain"
	"ai-service/internal/hub"
	mediauc "ai-service/internal/usecase/media"
	modeluc "ai-service/internal/usecase/model"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/jwt"
	"ai-service/pkg/middleware"
	"ai-service/pkg/storage"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/go-chi/chi/v5"
	"github.com/gorilla/websocket"
)

// ── Auth ──────────────────────────────────────────────────────────────────────

// serviceToken is loaded once from env at startup.
var serviceToken = os.Getenv("SERVICE_TOKEN")

func requireWorkerAuth(w http.ResponseWriter, r *http.Request) bool {
	auth := r.Header.Get("Authorization")
	secret := r.Header.Get("X-Internal-Secret")
	token := strings.TrimPrefix(auth, "Bearer ")
	if token == "" || serviceToken == "" || token != serviceToken {
		if secret == "" || serviceToken == "" || secret != serviceToken {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return false
		}
	}
	return true
}

// ── Handler ──────────────────────────────────────────────────────────────────

// DeviceInfo holds GPU/device metadata reported by a worker on heartbeat.
type DeviceInfo struct {
	Device        string  `json:"device"`
	CudaAvailable bool    `json:"cuda_available"`
	GPUName       *string `json:"gpu_name"`
	GPUCount      int     `json:"gpu_count"`
	TorchVersion  string  `json:"torch_version"`
	BaseModel     string  `json:"base_model"`
	// GPUs are live readings taken at the heartbeat (nvidia-smi on the worker).
	GPUs      []GPUReading `json:"gpus,omitempty"`
	WorkerID  string       `json:"worker_id"`
	UpdatedAt time.Time    `json:"updated_at"`
}

// GPUReading is one GPU's state at the worker's last heartbeat. Pointer
// fields are nil when the driver does not report them ("[N/A]").
type GPUReading struct {
	Index          int      `json:"index"`
	Name           string   `json:"name"`
	UtilizationPct *float64 `json:"utilization_pct,omitempty"`
	MemoryUsedMB   *float64 `json:"memory_used_mb,omitempty"`
	MemoryTotalMB  *float64 `json:"memory_total_mb,omitempty"`
	TemperatureC   *float64 `json:"temperature_c,omitempty"`
	PowerW         *float64 `json:"power_w,omitempty"`
	PowerLimitW    *float64 `json:"power_limit_w,omitempty"`
	FanPct         *float64 `json:"fan_pct,omitempty"`
}

// maxReportedGPUs bounds what one heartbeat can make the server keep in memory.
const maxReportedGPUs = 16

type WorkerHandler struct {
	modelUC     *modeluc.UseCase
	mediaUC     *mediauc.UseCase
	projectUC   *projectuc.UseCase
	storage     *storage.S3
	bucket      string
	hub         *hub.JobHub
	jwtMgr      *jwt.Manager
	wsUpgrader  websocket.Upgrader
	deviceMu    sync.RWMutex
	deviceInfos map[string]DeviceInfo
}

func NewWorkerHandler(
	api huma.API,
	router chi.Router,
	modelUC *modeluc.UseCase,
	mediaUC *mediauc.UseCase,
	projectUC *projectuc.UseCase,
	s3 *storage.S3,
	bucket string,
	jobHub *hub.JobHub,
	jwtMgr *jwt.Manager,
	checkOrigin func(*http.Request) bool,
) *WorkerHandler {
	h := &WorkerHandler{
		modelUC:     modelUC,
		mediaUC:     mediaUC,
		projectUC:   projectUC,
		storage:     s3,
		bucket:      bucket,
		hub:         jobHub,
		jwtMgr:      jwtMgr,
		wsUpgrader:  websocket.Upgrader{CheckOrigin: checkOrigin},
		deviceInfos: make(map[string]DeviceInfo),
	}

	// All worker routes use static SERVICE_TOKEN — not JWT. A GPU worker sends
	// it as either "Authorization: Bearer <token>" or "X-Internal-Secret:
	// <token>" (requireWorkerAuth accepts either); there's no per-worker
	// identity beyond the workerID path param it reports about itself.

	// POST /v1/workers/register — a worker calls this once on startup to
	// obtain (or re-obtain, if worker_key already exists) its workerID. Body:
	// {workerKey, workerType}. Returns {workerId, id} (same value twice, for
	// historical client compatibility).
	router.Post("/v1/workers/register", h.register)

	// POST /v1/workers/{workerID}/heartbeat — a worker calls this
	// periodically (every ~30s) to report it's alive and its current
	// status ("idle"/"busy"). Missing heartbeats are what eventually make a
	// worker look stale to admin tooling; there's no explicit "worker went
	// offline" push notification, only staleness inferred from the gap.
	router.Post("/v1/workers/{workerID}/heartbeat", h.heartbeat)

	// POST /v1/workers/{workerID}/jobs/pull — a worker polls this to claim
	// up to maxJobs queued jobs matching its supportedJobTypes. This is a
	// pull model, not push: the server never contacts a worker directly, the
	// worker is always the one initiating. Claimed jobs move to "running" and
	// are assigned to this workerID atomically, so two workers polling
	// simultaneously can't both claim the same job.
	router.Post("/v1/workers/{workerID}/jobs/pull", h.pullJobs)

	// POST /v1/jobs/{jobID}/progress — a worker reports incremental progress
	// (0-100 + a human-readable message, e.g. "epoch 12/50") while a job is
	// running. Purely informational for the UI's progress bar; has no effect
	// on job scheduling.
	router.Post("/v1/jobs/{jobID}/progress", h.progress)

	// POST /v1/jobs/{jobID}/artifacts — a worker uploads one output file
	// (multipart field "file", e.g. best.pt/best.onnx/metrics.json) produced
	// by a training job. Called once per artifact, before the final
	// complete call — the complete call's artifact list references these by
	// name/storageKey.
	router.Post("/v1/jobs/{jobID}/artifacts", h.uploadArtifact)

	// POST /v1/jobs/{jobID}/complete — a worker calls this exactly once when
	// a job finishes, success or failure. See completeJob's own doc comment
	// below for the training-vs-predict branching behavior.
	router.Post("/v1/jobs/{jobID}/complete", h.completeJob)

	// GET /internal/datasets/{datasetID}/export — a worker downloads a
	// dataset's full contents (labels, image metadata + presigned download
	// URLs, annotations) before training or running predict inference. See
	// exportDataset's own doc comment for the response shape.
	router.Get("/internal/datasets/{datasetID}/export", h.exportDataset)

	// POST /internal/images/{imageID}/annotations/batch — the predict
	// (pre-label) worker calls this to write newly-detected annotations onto
	// an image. Appends, does not replace — see addAnnotationsBatch's own
	// doc comment for why this must never reuse the save-annotations
	// full-replace semantics.
	router.Post("/internal/images/{imageID}/annotations/batch", h.addAnnotationsBatch)

	// POST /internal/datasets/{datasetID}/images/upload — the augment_detect
	// worker calls this to add a newly-generated augmented image into a
	// dataset (e.g. a rotated/color-jittered copy created as extra training
	// data). Functionally the same upload as the JWT-authenticated
	// POST /v1/datasets/{datasetId}/images/upload in media_handler.go, just
	// reachable with a worker's SERVICE_TOKEN instead of a user's JWT.
	router.Post("/internal/datasets/{datasetID}/images/upload", h.uploadImageInternal)

	// GET /v1/jobs/{jobID}/stream — WebSocket endpoint; frontend subscribes to
	// receive real-time progress events for a running job. Auth uses a short-lived
	// stream ticket because the browser WebSocket API does not support custom headers.
	// Path starts with /v1/jobs/ so the global JWT middleware is bypassed;
	// token is validated manually inside the handler.
	router.Get("/v1/jobs/{jobID}/stream", h.streamJob)

	// GET /v1/system/device-info — returns GPU/device metadata reported by each
	// worker in its last heartbeat. JWT-authenticated (path not in workerPaths).
	router.Get("/v1/system/device-info", h.deviceInfo)

	// POST /v1/projects/{projectKey}/videos/predict — upload a video file
	// (multipart field "file") and queue a predict_video job. Returns {jobId}.
	// model_version_id and confidence come from form fields.
	router.Post("/v1/projects/{projectKey}/videos/predict", h.predictVideo)

	return h
}

// ── Register ─────────────────────────────────────────────────────────────────

func (h *WorkerHandler) register(w http.ResponseWriter, r *http.Request) {
	if !requireWorkerAuth(w, r) {
		return
	}
	var body struct {
		WorkerKey  string `json:"workerKey"`
		WorkerType string `json:"workerType"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, `{"error":"bad request"}`, http.StatusBadRequest)
		return
	}
	w2, err := h.modelUC.RegisterWorker(r.Context(), body.WorkerKey, body.WorkerType)
	if err != nil {
		http.Error(w, `{"error":"register failed"}`, http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]string{"workerId": w2.ID, "id": w2.ID})
}

// ── Heartbeat ─────────────────────────────────────────────────────────────────

func (h *WorkerHandler) heartbeat(w http.ResponseWriter, r *http.Request) {
	if !requireWorkerAuth(w, r) {
		return
	}
	workerID := chi.URLParam(r, "workerID")
	var body struct {
		Status     string      `json:"status"`
		DeviceInfo *DeviceInfo `json:"deviceInfo,omitempty"`
		// RunningJobIDs is what the worker is actually executing. Only these
		// leases are renewed, so a job it dropped or lost in a restart expires
		// and is reclaimed. Absent (older workers) renews everything it holds.
		RunningJobIDs *[]string `json:"runningJobIds,omitempty"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	status := body.Status
	if status == "" {
		status = "idle"
	}
	_ = h.modelUC.UpdateWorkerHeartbeat(r.Context(), workerID, status)
	var running []string
	if body.RunningJobIDs != nil {
		running = append([]string{}, (*body.RunningJobIDs)...)
	}
	if err := h.modelUC.RenewJobLeases(r.Context(), workerID, running); err != nil {
		log.Printf("renew job leases for worker %s: %v", workerID, err)
	}

	if body.DeviceInfo != nil {
		info := *body.DeviceInfo
		if len(info.GPUs) > maxReportedGPUs {
			info.GPUs = info.GPUs[:maxReportedGPUs]
		}
		info.WorkerID = workerID
		info.UpdatedAt = time.Now()
		h.deviceMu.Lock()
		h.deviceInfos[workerID] = info
		h.deviceMu.Unlock()
	}

	cancelIDs, _ := h.modelUC.ListCancellingJobsForWorker(r.Context(), workerID)
	if cancelIDs == nil {
		cancelIDs = []string{}
	}
	writeJSON(w, map[string]any{"ok": "1", "cancelJobIds": cancelIDs})
}

// ── Pull Jobs ─────────────────────────────────────────────────────────────────

func (h *WorkerHandler) pullJobs(w http.ResponseWriter, r *http.Request) {
	if !requireWorkerAuth(w, r) {
		return
	}
	workerID := chi.URLParam(r, "workerID")
	var body struct {
		MaxJobs           int      `json:"maxJobs"`
		SupportedJobTypes []string `json:"supportedJobTypes"`
		// RequestID is the same across a worker's retries of one pull; a retry
		// after a lost response gets the jobs the first attempt claimed.
		RequestID string `json:"requestId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, `{"error":"bad request"}`, http.StatusBadRequest)
		return
	}
	if body.MaxJobs <= 0 {
		body.MaxJobs = 1
	}
	if len(body.RequestID) > 128 {
		http.Error(w, `{"error":"requestId too long"}`, http.StatusBadRequest)
		return
	}

	jobs, err := h.modelUC.ClaimNextJobs(r.Context(), workerID, body.RequestID, body.SupportedJobTypes, body.MaxJobs)
	if err != nil {
		http.Error(w, `{"error":"pull failed"}`, http.StatusInternalServerError)
		return
	}

	type jobItem struct {
		JobID   string         `json:"jobId"`
		JobType string         `json:"jobType"`
		Payload map[string]any `json:"payload"`
	}

	items := make([]jobItem, 0, len(jobs))
	for _, j := range jobs {
		payload, err := h.buildJobPayload(r.Context(), j)
		if err != nil {
			// Claimed jobs must not remain running with an unusable download payload.
			if _, failErr := h.modelUC.FailJob(r.Context(), j.ID, "cannot prepare authorized artifact downloads"); failErr != nil {
				http.Error(w, `{"error":"prepare job failed"}`, http.StatusInternalServerError)
				return
			}
			continue
		}
		items = append(items, jobItem{
			JobID:   j.ID,
			JobType: j.JobType,
			Payload: payload,
		})
	}
	writeJSON(w, map[string]any{"jobs": items})
}

func (h *WorkerHandler) buildJobPayload(ctx context.Context, j domain.TrainingJob) (map[string]any, error) {
	var datasetID string
	if j.DatasetID != nil {
		datasetID = *j.DatasetID
	}
	p := map[string]any{
		"datasetId": datasetID,
		"runId":     j.ID,
		"batchSize": 16,
		"imgsz":     640,
		"epochs":    100,
		"model":     "yolo26s",
	}

	var stored map[string]any
	if j.Payload != nil && len(*j.Payload) > 0 {
		_ = json.Unmarshal(*j.Payload, &stored)
	}
	if stored == nil {
		stored = map[string]any{}
	}

	if j.JobType == "predict" || j.JobType == "predict_video" {
		confidence := 0.5
		if c, ok := stored["confidence"].(float64); ok && c > 0 {
			confidence = c
		}
		p["confidence"] = confidence
		// Defaults to false (persist nothing) unless the caller explicitly
		// requested the real "Auto-Label Dataset" behavior — see
		// CreateJobInput.SaveAnnotations. A missing/non-bool value in stored
		// (e.g. an older job created before this field existed) also lands on
		// false, which is the safe direction for this default.
		saveAnnotations, _ := stored["save_annotations"].(bool)
		p["saveAnnotations"] = saveAnnotations
		// Scope of a pre-annotation job; absent means every image in the dataset.
		if raw, ok := stored["image_ids"].([]any); ok && len(raw) > 0 {
			imageIDs := make([]string, 0, len(raw))
			for _, v := range raw {
				if id, ok := v.(string); ok && id != "" {
					imageIDs = append(imageIDs, id)
				}
			}
			if len(imageIDs) > 0 {
				p["imageIds"] = imageIDs
			}
		}

		if mvID, ok := stored["model_version_id"].(string); ok && mvID != "" {
			mv, err := h.modelUC.GetModelVersion(ctx, mvID)
			if err != nil || mv == nil || mv.StorageKey == nil || mv.ProjectID != j.ProjectID {
				return nil, fmt.Errorf("model not available for job")
			}
			bucket := h.bucket
			if mv.StorageBucket != nil && *mv.StorageBucket != "" {
				bucket = *mv.StorageBucket
			}
			u, err := h.storage.PresignedGetURL(ctx, bucket, *mv.StorageKey, artifactURLTTL)
			if err != nil {
				return nil, fmt.Errorf("cannot sign model download")
			}
			p["modelDownloadUrl"] = u
		}

		if j.JobType == "predict_video" {
			if videoKey, ok := stored["video_key"].(string); ok && videoKey != "" {
				if !strings.HasPrefix(videoKey, "videos/"+j.ProjectID+"/") {
					return nil, fmt.Errorf("video not available for job")
				}
				u, err := h.storage.PresignedGetURL(ctx, h.bucket, videoKey, artifactURLTTL)
				if err != nil {
					return nil, fmt.Errorf("cannot sign video download")
				}
				p["videoDownloadUrl"] = u
			}
			delete(p, "datasetId")
		}
		return p, nil
	}

	// Training jobs
	if ep, ok := stored["epochs"]; ok {
		p["epochs"] = ep
	}
	if ms, ok := stored["model_size"].(string); ok {
		p["model"] = "yolo26" + ms
	}
	return p, nil
}

// ── Progress ──────────────────────────────────────────────────────────────────

func (h *WorkerHandler) progress(w http.ResponseWriter, r *http.Request) {
	if !requireWorkerAuth(w, r) {
		return
	}
	jobID := chi.URLParam(r, "jobID")
	var body struct {
		Progress int            `json:"progress"`
		Message  string         `json:"message"`
		Metrics  map[string]any `json:"metrics,omitempty"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	var metricsBytes []byte
	if body.Metrics != nil {
		metricsBytes, _ = json.Marshal(body.Metrics)
	}
	_ = h.modelUC.UpdateJobProgress(r.Context(), jobID, body.Progress, body.Message, metricsBytes)
	h.hub.Publish(jobID, hub.Event{
		Type:     "progress",
		Progress: body.Progress,
		Message:  body.Message,
		Metrics:  body.Metrics,
	})
	writeJSON(w, map[string]string{"ok": "1"})
}

// ── Upload Artifact ───────────────────────────────────────────────────────────

func (h *WorkerHandler) uploadArtifact(w http.ResponseWriter, r *http.Request) {
	if !requireWorkerAuth(w, r) {
		return
	}
	jobID := chi.URLParam(r, "jobID")

	cleanup, ok := parseLimitedMultipart(w, r, maxArtifactUploadBytes)
	if !ok {
		return
	}
	defer cleanup()
	file, fh, err := r.FormFile("file")
	if err != nil {
		http.Error(w, `{"error":"no file"}`, http.StatusBadRequest)
		return
	}
	defer file.Close()

	ext := filepath.Ext(fh.Filename)
	storageKey := fmt.Sprintf("models/%s/%s%s", jobID, fh.Filename, "")
	storageKey = fmt.Sprintf("models/%s/%d%s", jobID, time.Now().UnixNano(), ext)

	contentType := fh.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/octet-stream"
	}

	if err := h.storage.Upload(r.Context(), storageKey, contentType, fh.Size, file); err != nil {
		http.Error(w, `{"error":"upload failed"}`, http.StatusInternalServerError)
		return
	}

	writeJSON(w, map[string]string{"storageKey": storageKey})
}

// ── Complete Job ──────────────────────────────────────────────────────────────

// completeJob handles a worker's final report for a job.
//
// status="failed" just records the error message and stops there — no
// artifacts are expected. status="success" looks for a ".pt"-suffixed
// artifact (the model weights) and an optional ".onnx" one among the ones
// already uploaded via uploadArtifact, then branches on job type:
//   - predict jobs (pre-label) only mark the job complete — they produce
//     annotations (already written via addAnnotationsBatch during the run),
//     not a new model, so no ModelVersion row is created here.
//   - every other job type (training) creates a new ModelVersion row from
//     the uploaded artifacts + reported metrics. This distinction matters:
//     before it existed, predict jobs incorrectly created a bogus empty
//     model version on every completion.
func (h *WorkerHandler) completeJob(w http.ResponseWriter, r *http.Request) {
	if !requireWorkerAuth(w, r) {
		return
	}
	jobID := chi.URLParam(r, "jobID")

	var body struct {
		Status     string           `json:"status"` // "success" | "failed"
		Artifacts  []map[string]any `json:"artifacts"`
		Error      string           `json:"error"`
		ResultJSON map[string]any   `json:"resultJson"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, `{"error":"bad request"}`, http.StatusBadRequest)
		return
	}

	ctx := r.Context()

	if body.Status != "success" {
		errMsg := body.Error
		if errMsg == "" {
			errMsg = "unknown error"
		}
		changed, err := h.modelUC.FailJob(ctx, jobID, errMsg)
		if err != nil {
			http.Error(w, `{"error":"fail failed"}`, http.StatusInternalServerError)
			return
		}
		if !changed {
			writeDuplicateComplete(w)
			return
		}
		h.hub.Publish(jobID, hub.Event{Type: "failed", Status: "failed", Error: errMsg})
		writeJSON(w, map[string]string{"ok": "1"})
		return
	}

	// Find best.pt storage key
	var ptKey, onnxKey string
	for _, art := range body.Artifacts {
		name, _ := art["name"].(string)
		sk, _ := art["storageKey"].(string)
		if strings.HasSuffix(name, ".pt") && ptKey == "" {
			ptKey = sk
		}
		if strings.HasSuffix(name, ".onnx") {
			onnxKey = sk
		}
	}

	// Extract metrics from result
	var metricsBytes []byte
	if body.ResultJSON != nil {
		metricsBytes, _ = json.Marshal(body.ResultJSON)
	}

	// Get job to find project_id
	job, err := h.modelUC.GetJob(ctx, jobID)
	if err != nil || job == nil {
		http.Error(w, `{"error":"job not found"}`, http.StatusNotFound)
		return
	}

	// predict and predict_video don't produce a trained model version.
	if job.JobType == "predict" {
		changed, err := h.modelUC.CompleteJobOnly(ctx, jobID, metricsBytes, metricsBytes)
		if err != nil {
			http.Error(w, `{"error":"complete failed"}`, http.StatusInternalServerError)
			return
		}
		if !changed {
			writeDuplicateComplete(w)
			return
		}
		h.hub.Publish(jobID, hub.Event{Type: "complete", Status: "completed", Progress: 100})
		writeJSON(w, map[string]string{"ok": "1"})
		return
	}

	// Verification / inference-only training jobs run through the same
	// completion endpoint but never produce a project ModelVersion and carry
	// no detect class metadata. Treat them like predict: record the result and
	// stop. Routing them into the detect-metadata gate below force-failed every
	// successful run and discarded its artifacts.
	if job.JobType == "train_verify" || job.JobType == "infer_test" {
		changed, err := h.modelUC.CompleteJobOnly(ctx, jobID, metricsBytes, metricsBytes)
		if err != nil {
			http.Error(w, `{"error":"complete failed"}`, http.StatusInternalServerError)
			return
		}
		if !changed {
			writeDuplicateComplete(w)
			return
		}
		h.hub.Publish(jobID, hub.Event{Type: "complete", Status: "completed", Progress: 100})
		writeJSON(w, map[string]string{"ok": "1"})
		return
	}

	if job.JobType == "predict_video" {
		// Persist the object key; authorized job reads mint a fresh expiring URL.
		var mp4Key string
		for _, art := range body.Artifacts {
			name, _ := art["name"].(string)
			sk, _ := art["storageKey"].(string)
			if strings.HasSuffix(name, ".mp4") && mp4Key == "" {
				mp4Key = sk
			}
		}
		if mp4Key != "" {
			resultMap := map[string]any{
				"annotatedVideoKey": mp4Key,
			}
			metricsBytes, _ = json.Marshal(resultMap)
		}
		changed, err := h.modelUC.CompleteJobOnly(ctx, jobID, metricsBytes, metricsBytes)
		if err != nil {
			http.Error(w, `{"error":"complete failed"}`, http.StatusInternalServerError)
			return
		}
		if !changed {
			writeDuplicateComplete(w)
			return
		}
		h.hub.Publish(jobID, hub.Event{Type: "complete", Status: "completed", Progress: 100})
		writeJSON(w, map[string]string{"ok": "1"})
		return
	}

	outputMetadata := []byte(`{}`)
	if value, ok := body.ResultJSON["output_metadata"]; ok {
		outputMetadata, _ = json.Marshal(value)
	}
	if err := validateModelOutputMetadata("detect", outputMetadata, true); err != nil {
		errMsg := "training result is missing valid class metadata: " + err.Error()
		_, _ = h.modelUC.FailJob(ctx, jobID, errMsg)
		h.hub.Publish(jobID, hub.Event{Type: "error", Status: "failed", Message: errMsg})
		http.Error(w, fmt.Sprintf(`{"error":%q}`, errMsg), http.StatusUnprocessableEntity)
		return
	}

	changed, err := h.modelUC.CompleteJobWithVersion(ctx, modeluc.CompleteJobParams{
		JobID:          jobID,
		ProjectID:      job.ProjectID,
		StorageKey:     ptKey,
		OnnxKey:        onnxKey,
		Bucket:         h.bucket,
		Metrics:        metricsBytes,
		Result:         metricsBytes,
		TaskType:       "detect",
		OutputMetadata: outputMetadata,
	})
	if err != nil {
		http.Error(w, `{"error":"complete failed"}`, http.StatusInternalServerError)
		return
	}
	if !changed {
		writeDuplicateComplete(w)
		return
	}

	h.hub.Publish(jobID, hub.Event{Type: "complete", Status: "completed", Progress: 100})
	writeJSON(w, map[string]string{"ok": "1"})
}

// writeDuplicateComplete answers a completion for a job that is no longer
// held (a retried /complete, or one the lease sweeper already reclaimed): 200
// so the worker stops retrying, and nothing is recorded twice.
func writeDuplicateComplete(w http.ResponseWriter) {
	writeJSON(w, map[string]string{"ok": "1", "duplicate": "1"})
}

// ── Internal Dataset Export ───────────────────────────────────────────────────

// exportDataset returns everything a worker needs to build a local training
// set or run predict inference, in one call: {labels: [...], images: [...],
// annotations: [...]}. Each image entry includes a short-lived presigned
// MinIO download URL — the worker downloads the actual image bytes directly
// from storage using that URL, not through this API. See
// mediauc.ExportDataset for the exact shape.
func (h *WorkerHandler) exportDataset(w http.ResponseWriter, r *http.Request) {
	if !requireWorkerAuth(w, r) {
		return
	}
	datasetID := chi.URLParam(r, "datasetID")

	export, err := h.mediaUC.ExportDataset(r.Context(), datasetID, h.storage, h.bucket)
	if err != nil {
		http.Error(w, `{"success":false,"error":"export failed"}`, http.StatusInternalServerError)
		return
	}

	writeJSON(w, map[string]any{"success": true, "data": export})
}

// ── Internal Annotation Batch Insert ────────────────────────────────────────────

// addAnnotationsBatch appends AI-detected annotations to an image —
// deliberately an append, never the destructive full-replace that the
// JWT-authenticated save-annotations endpoint does. A predict/pre-label job
// runs across many images that may already have manual annotations on them;
// wiping those out on every pre-label run would destroy real human work.
// Each geometry is a JSON-encoded string of normalized (0-1) {x,y,width,height}
// — matching bbox.go's convention that coordinates are relative to image
// size, not raw pixels.
func (h *WorkerHandler) addAnnotationsBatch(w http.ResponseWriter, r *http.Request) {
	if !requireWorkerAuth(w, r) {
		return
	}
	imageID := chi.URLParam(r, "imageID")

	var body struct {
		JobID       string `json:"jobId"`
		Annotations []struct {
			LabelID        string `json:"labelId"`
			AnnotationType string `json:"annotationType"`
			// Geometry is a JSON-encoded string of normalized (0-1) {x,y,width,height}.
			Geometry string `json:"geometry"`
		} `json:"annotations"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, map[string]any{"success": false, "error": "bad request"})
		return
	}

	var jobIDPtr *string
	if body.JobID != "" {
		jobIDPtr = &body.JobID
	}

	items := make([]mediauc.AnnotationInput, 0, len(body.Annotations))
	for _, ann := range body.Annotations {
		var geom struct {
			X, Y, Width, Height float64
		}
		if err := json.Unmarshal([]byte(ann.Geometry), &geom); err != nil {
			continue
		}
		labelID := ann.LabelID
		items = append(items, mediauc.AnnotationInput{
			LabelID: &labelID,
			BBox:    &domain.BBox{X: geom.X, Y: geom.Y, W: geom.Width, H: geom.Height},
			Source:  "ai_assist",
			JobID:   jobIDPtr,
		})
	}

	if _, err := h.mediaUC.AddAnnotations(r.Context(), imageID, items); err != nil {
		writeJSON(w, map[string]any{"success": false, "error": "save failed"})
		return
	}

	writeJSON(w, map[string]any{"success": true})
}

// ── Internal Image Upload ────────────────────────────────────────────────────

func (h *WorkerHandler) uploadImageInternal(w http.ResponseWriter, r *http.Request) {
	if !requireWorkerAuth(w, r) {
		return
	}
	datasetID := chi.URLParam(r, "datasetID")

	cleanup, ok := parseLimitedMultipart(w, r, maxImageUploadBytes)
	if !ok {
		return
	}
	defer cleanup()
	file, header, err := r.FormFile("file")
	if err != nil {
		writeJSON(w, map[string]any{"success": false, "error": "missing file field"})
		return
	}
	defer file.Close()

	contentType := header.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/octet-stream"
	}

	img, err := h.mediaUC.UploadImage(r.Context(), datasetID, header.Filename, contentType, header.Size, file)
	if err != nil {
		writeJSON(w, map[string]any{"success": false, "error": "upload failed"})
		return
	}

	writeJSON(w, map[string]any{"success": true, "data": map[string]any{"imageId": img.ID}})
}

// ── helpers ───────────────────────────────────────────────────────────────────

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

// ── Import pretrained model (chi raw route) ───────────────────────────────────

// RegisterImportRoute wires up the one user-facing (JWT-authenticated, not
// SERVICE_TOKEN) route on WorkerHandler — kept separate from NewWorkerHandler
// because it needs to sit behind the same JWT auth middleware chain as the
// rest of the app's chi routes, not the SERVICE_TOKEN check every other
// route on this handler uses.
func (h *WorkerHandler) RegisterImportRoute(router chi.Router) {
	router.Post("/v1/projects/{projectKey}/models/import", h.importModel)
}

// importModel lets a user upload a ready-made .pt file (multipart field
// "model") directly into a project as a new model version, bypassing the
// whole train-a-job pipeline entirely — for when someone already has a
// trained weight file from elsewhere and just wants to use it. Uses JWT auth
// (checked via chi middleware, claims available in ctx), unlike every other
// route in this file which is worker-only.
func (h *WorkerHandler) importModel(w http.ResponseWriter, r *http.Request) {
	projectKey := chi.URLParam(r, "projectKey")

	log.Printf("[import_debug] Content-Type: %s", r.Header.Get("Content-Type"))
	log.Printf("[import_debug] Content-Length: %s", r.Header.Get("Content-Length"))
	log.Printf("[import_debug] Transfer-Encoding: %s", r.Header.Get("Transfer-Encoding"))

	cleanup, ok := parseLimitedMultipart(w, r, maxArtifactUploadBytes)
	if !ok {
		return
	}
	defer cleanup()
	file, fh, err := r.FormFile("model")
	if err != nil {
		log.Printf("[worker_handler] FormFile err: %v\n", err)
		http.Error(w, `{"error":"no model file"}`, http.StatusBadRequest)
		return
	}
	defer file.Close()

	name := r.FormValue("name")
	if name == "" {
		name = strings.TrimSuffix(fh.Filename, filepath.Ext(fh.Filename))
	}
	taskType := strings.TrimSpace(r.FormValue("task_type"))
	if taskType == "" {
		taskType = "detect"
	}
	if taskType != "detect" && taskType != "pose" {
		http.Error(w, `{"error":"task_type must be detect or pose"}`, http.StatusBadRequest)
		return
	}
	outputMetadata := []byte(strings.TrimSpace(r.FormValue("output_metadata")))
	if len(outputMetadata) == 0 {
		outputMetadata = []byte(`{}`)
	}
	if !json.Valid(outputMetadata) {
		http.Error(w, `{"error":"output_metadata must be valid JSON"}`, http.StatusBadRequest)
		return
	}
	if err := validateModelOutputMetadata(taskType, outputMetadata, true); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		writeJSON(w, map[string]string{"error": err.Error()})
		return
	}

	ctx := r.Context()

	// Resolve project
	caller := callerFromRequest(r)
	p, err := h.projectUC.GetByKey(ctx, projectKey, caller)
	if err != nil || p == nil {
		http.Error(w, `{"error":"project not found"}`, http.StatusNotFound)
		return
	}

	ext := filepath.Ext(fh.Filename)
	storageKey := fmt.Sprintf("models/pretrained/%s/%d%s", p.ID, time.Now().UnixNano(), ext)

	if err := h.storage.Upload(ctx, storageKey, "application/octet-stream", fh.Size, file); err != nil {
		log.Printf("[worker_handler] PutObject err: %v\n", err)
		http.Error(w, `{"error":"upload failed"}`, http.StatusInternalServerError)
		return
	}

	mv, err := h.modelUC.ImportPretrainedModel(ctx, modeluc.ImportModelParams{
		ProjectID:      p.ID,
		Name:           name,
		StorageKey:     storageKey,
		Bucket:         h.bucket,
		TaskType:       taskType,
		OutputMetadata: outputMetadata,
	})
	if err != nil {
		log.Printf("[worker_handler] ImportPretrainedModel err: %v\n", err)
		http.Error(w, `{"error":"import failed"}`, http.StatusInternalServerError)
		return
	}

	writeJSON(w, map[string]any{"data": mv})
}

// validateModelOutputMetadata checks a model's output_metadata blob.
//
// requirePresence=true is the strict form used when a worker reports a freshly
// trained model: the task-appropriate metadata (detect class_names, pose
// keypoint_count) MUST be present. requirePresence=false is the lenient form
// used at deployment time, where a model version trained before this metadata
// existed legitimately has an empty blob — that must not block deploying an
// already-published workflow. Malformed JSON and empty/duplicate class names
// are rejected in both modes.
func validateModelOutputMetadata(taskType string, raw []byte, requirePresence bool) error {
	var metadata struct {
		ClassNames    []string `json:"class_names"`
		KeypointCount int      `json:"keypoint_count"`
	}
	if len(raw) == 0 {
		if requirePresence {
			return errors.New("output_metadata is empty")
		}
		return nil
	}
	if err := json.Unmarshal(raw, &metadata); err != nil {
		return errors.New("output_metadata must be valid JSON")
	}
	seen := map[string]bool{}
	for i, name := range metadata.ClassNames {
		name = strings.TrimSpace(name)
		if name == "" {
			return fmt.Errorf("class_names[%d] must not be empty", i)
		}
		if seen[name] {
			return fmt.Errorf("class_names contains duplicate %q", name)
		}
		seen[name] = true
	}
	if !requirePresence {
		return nil
	}
	if taskType == "detect" && len(metadata.ClassNames) == 0 {
		return errors.New("detect models require output_metadata.class_names in model index order")
	}
	if taskType == "pose" && metadata.KeypointCount <= 0 {
		return errors.New("pose models require output_metadata.keypoint_count")
	}
	return nil
}

// ── WebSocket job stream ───────────────────────────────────────────────────────

// streamJob upgrades to WebSocket and streams hub.Events for the given job ID.
// Authentication is established by the global middleware from a short-lived,
// single-use stream ticket before this handler runs.
// Connecting to an already-complete job sends the terminal event immediately.
func (h *WorkerHandler) streamJob(w http.ResponseWriter, r *http.Request) {
	if middleware.ClaimsFrom(r.Context()) == nil {
		http.Error(w, `{"error":"missing token"}`, http.StatusUnauthorized)
		return
	}

	jobID := chi.URLParam(r, "jobID")

	conn, err := h.wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	// If job is already terminal, send final event and close immediately.
	job, err := h.modelUC.GetJob(r.Context(), jobID)
	if err == nil && job != nil {
		switch job.Status {
		case domain.JobStatusCompleted:
			_ = conn.WriteJSON(hub.Event{Type: "complete", Status: "completed", Progress: 100})
			return
		case domain.JobStatusFailed:
			errMsg := ""
			if job.Error != nil {
				errMsg = *job.Error
			}
			_ = conn.WriteJSON(hub.Event{Type: "failed", Status: "failed", Error: errMsg})
			return
		default:
			// Send current progress snapshot so the client isn't blank on connect.
			msg := ""
			if job.ProgressMsg != nil {
				msg = *job.ProgressMsg
			}
			_ = conn.WriteJSON(hub.Event{
				Type:     "progress",
				Progress: job.Progress,
				Message:  msg,
			})
		}
	}

	ch := h.hub.Subscribe(jobID)
	defer h.hub.Unsubscribe(jobID, ch)

	ping := time.NewTicker(30 * time.Second)
	defer ping.Stop()

	for {
		select {
		case event, ok := <-ch:
			if !ok {
				return
			}
			if err := conn.WriteJSON(event); err != nil {
				return
			}
			if event.Type == "complete" || event.Type == "failed" {
				return
			}
		case <-ping.C:
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		case <-r.Context().Done():
			return
		}
	}
}

// ── Device info ───────────────────────────────────────────────────────────────

// deviceInfo returns GPU metadata reported by each worker in its last heartbeat.
// Path is /v1/system/device-info (not in workerPaths) → JWT middleware runs.
func (h *WorkerHandler) deviceInfo(w http.ResponseWriter, r *http.Request) {
	h.deviceMu.RLock()
	infos := make([]DeviceInfo, 0, len(h.deviceInfos))
	for _, d := range h.deviceInfos {
		infos = append(infos, d)
	}
	h.deviceMu.RUnlock()
	writeJSON(w, map[string]any{"data": infos})
}

// ── Predict Video ─────────────────────────────────────────────────────────────

// predictVideo accepts a multipart video upload, stores it in S3, and queues
// a predict_video job. The worker downloads the video, runs YOLO frame-by-frame,
// renders bounding boxes, and uploads an annotated .mp4 back via completeJob.
// Form fields: file (required), model_version_id (required), confidence (optional, default 0.5).
func (h *WorkerHandler) predictVideo(w http.ResponseWriter, r *http.Request) {
	projectKey := chi.URLParam(r, "projectKey")

	caller := callerFromRequest(r)
	if caller.UserID == "" {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}

	ctx := r.Context()
	p, err := h.projectUC.GetByKey(ctx, projectKey, caller)
	if err != nil || p == nil {
		http.Error(w, `{"error":"project not found"}`, http.StatusNotFound)
		return
	}

	cleanup, ok := parseLimitedMultipart(w, r, maxVideoUploadBytes)
	if !ok {
		return
	}
	defer cleanup()
	file, fh, err := r.FormFile("file")
	if err != nil {
		http.Error(w, `{"error":"no file"}`, http.StatusBadRequest)
		return
	}
	defer file.Close()

	modelVersionID := r.FormValue("model_version_id")
	if modelVersionID == "" {
		http.Error(w, `{"error":"model_version_id is required"}`, http.StatusBadRequest)
		return
	}

	confidence := 0.5
	if c := r.FormValue("confidence"); c != "" {
		if cv, err := fmt.Sscanf(c, "%f", &confidence); cv == 0 || err != nil {
			confidence = 0.5
		}
	}

	ext := filepath.Ext(fh.Filename)
	storageKey := fmt.Sprintf("videos/%s/%d%s", p.ID, time.Now().UnixNano(), ext)

	if err := h.storage.Upload(ctx, storageKey, "video/mp4", fh.Size, file); err != nil {
		http.Error(w, `{"error":"upload failed"}`, http.StatusInternalServerError)
		return
	}

	job, err := h.modelUC.CreateJob(ctx, modeluc.CreateJobParams{
		ProjectID:      p.ID,
		JobType:        "predict_video",
		ModelVersionID: modelVersionID,
		Confidence:     confidence,
		VideoKey:       storageKey,
		CreatedBy:      caller.UserID,
	})
	if err != nil {
		http.Error(w, `{"error":"failed to create job"}`, http.StatusInternalServerError)
		return
	}

	writeJSON(w, map[string]any{"jobId": job.ID})
}

func callerFromRequest(r *http.Request) projectuc.Caller {
	c := middleware.ClaimsFrom(r.Context())
	if c == nil {
		return projectuc.Caller{}
	}
	return projectuc.Caller{
		UserID:  c.UserID,
		IsAdmin: c.IsAdmin,
	}
}

// needsContext suppresses unused import warnings
var _ = context.Background
