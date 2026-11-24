package http

import (
	"ai-service/internal/domain"
	mediauc "ai-service/internal/usecase/media"
	modeluc "ai-service/internal/usecase/model"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/middleware"
	"ai-service/pkg/storage"
	"context"
	"encoding/json"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
)

// ── DTOs ─────────────────────────────────────────────────────────────────────

type CreateJobInput struct {
	ProjectKey string `path:"project_key"`
	Body       struct {
		DatasetID      string  `json:"dataset_id"`
		JobType        string  `json:"job_type,omitempty"` // train_detect | predict
		Epochs         int     `json:"epochs,omitempty"`
		ModelSize      string  `json:"model_size,omitempty"`       // n | s | m | l | x
		ModelVersionID string  `json:"model_version_id,omitempty"` // for predict jobs
		Confidence     float64 `json:"confidence,omitempty"`       // for predict jobs (0.1–0.95)
		// SaveAnnotations controls whether a predict job persists its detections
		// as real dataset annotations (the "Auto-Label Dataset" use case,
		// DatasetsTab.tsx/LabelingTab.tsx — must pass true) or only returns them
		// for a one-off test view (Model Testing tab — omits this, defaulting to
		// false so a "Test" click never pollutes the dataset's real labels).
		SaveAnnotations bool `json:"save_annotations,omitempty"` // for predict jobs
		// ImageIDs limits a predict job to these images of the dataset (at most 500). Empty keeps the
		// original behavior: every image in the dataset. Used to pre-annotate images just imported from
		// Event evidence without predicting again on images that already carry annotations.
		ImageIDs []string `json:"image_ids,omitempty"` // for predict jobs
	}
}

type JobOutput struct {
	Body struct {
		Data *domain.TrainingJob `json:"data"`
	}
}

type ListJobsInput struct {
	ProjectKey string `path:"project_key"`
	Status     string `query:"status"`
}

type ListJobsOutput struct {
	Body struct {
		Data []domain.TrainingJob `json:"data"`
	}
}

type JobByIDInput struct {
	JobID string `path:"job_id"`
}

type ListModelVersionsInput struct {
	ProjectKey string `path:"project_key"`
}

type ListWorkersOutput struct {
	Body struct {
		Data []domain.Worker `json:"data"`
	}
}

type CreateWorkerInput struct {
	Body struct {
		WorkerKey  string `json:"worker_key"`
		WorkerType string `json:"worker_type"`
	}
}

type CreateWorkerOutput struct {
	Body struct {
		Data domain.Worker `json:"data"`
	}
}

type DeleteWorkerInput struct {
	WorkerID string `path:"worker_id"`
}

type ListModelVersionsOutput struct {
	Body struct {
		Data []domain.ModelVersion `json:"data"`
	}
}

// ── Pretrained DTOs ───────────────────────────────────────────────────────────

type ListPretrainedOutput struct {
	Body struct {
		Data []domain.PretrainedModel `json:"data"`
	}
}

type PretrainedByIDInput struct {
	ModelID string `path:"model_id"`
}

type PretrainedOutput struct {
	Body struct {
		Data *domain.PretrainedModel `json:"data"`
	}
}

type CreatePretrainedInput struct {
	Body struct {
		Name         string   `json:"name"`
		Description  string   `json:"description"`
		Category     string   `json:"category"`
		Labels       []string `json:"labels"`
		Architecture string   `json:"architecture"`
		Map50        float64  `json:"map50"`
		Map5095      float64  `json:"map5095"`
		Precision    float64  `json:"precision"`
		Recall       float64  `json:"recall"`
		TrainedOn    string   `json:"trained_on"`
		ImgSize      int      `json:"img_size"`
	}
}

type UsePretrainedInput struct {
	ModelID string `path:"model_id"`
	Body    struct {
		ProjectID string `json:"project_id"`
	}
}

type UsePretrainedOutput struct {
	Body struct {
		Data *domain.ModelVersion `json:"data"`
	}
}

// ── Handler ──────────────────────────────────────────────────────────────────

type ModelHandler struct {
	storage   artifactSigner
	bucket    string
	modelUC   *modeluc.UseCase
	projectUC *projectuc.UseCase
	mediaUC   *mediauc.UseCase
}

func NewModelHandler(
	api huma.API,
	modelUC *modeluc.UseCase,
	projectUC *projectuc.UseCase,
	mediaUC *mediauc.UseCase,
	s3 *storage.S3,
	bucket string,
) {
	h := &ModelHandler{modelUC: modelUC, projectUC: projectUC, mediaUC: mediaUC, storage: s3, bucket: bucket}

	huma.Register(api, huma.Operation{
		OperationID: "create-training-job",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/jobs",
		Summary:     "Create a training job",
		Tags:        []string{"Jobs"},
		Description: `Queues a new async job for a GPU worker to pick up — either training a model (` + "`job_type: \"train_detect\"`" + `, the default) or running pre-label inference over a dataset with an existing model (` + "`job_type: \"predict\"`" + `). This just enqueues the job in ` + "`queued`" + ` status and returns immediately; the actual work happens later on whichever worker polls it up via the separate SERVICE_TOKEN-authenticated worker API (see worker_handler.go) — track progress with get-training-job or list-training-jobs.

Field meaning depends on ` + "`job_type`" + `: for training, ` + "`dataset_id`" + `/` + "`epochs`" + ` (default 100)/` + "`model_size`" + ` (n/s/m/l/x, default n) matter; for predict, ` + "`dataset_id`" + ` (which dataset to run inference over)/` + "`model_version_id`" + ` (which trained model to use)/` + "`confidence`" + ` (0.1–0.95, default 0.5) matter instead. A successful predict job writes new AI-assisted annotations into the dataset — it does not produce a new model version.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createJob)

	huma.Register(api, huma.Operation{
		OperationID: "list-training-jobs",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/jobs",
		Summary:     "List training jobs for a project",
		Tags:        []string{"Jobs"},
		Description: `Lists every job (training or predict) ever created for a project, newest first, optionally filtered by ` + "`?status=`" + ` (` + "`queued`" + `/` + "`running`" + `/` + "`completed`" + `/` + "`failed`" + `). Each job includes live ` + "`progress`" + ` (0–100) and ` + "`progress_msg`" + ` if a worker has started reporting in — poll this (or get-training-job for one specific job) to drive a progress bar in the UI.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listJobs)

	huma.Register(api, huma.Operation{
		OperationID: "get-training-job",
		Method:      http.MethodGet,
		Path:        "/v1/jobs/{job_id}",
		Summary:     "Get a training job by ID",
		Tags:        []string{"Jobs"},
		Description: `Fetches one job's full current state by ID — status, progress, and (once ` + "`completed`" + ` or ` + "`failed`" + `) ` + "`result`" + `/` + "`error`" + `. Unlike most other endpoints, this one is not path-scoped under a project (` + "`/v1/jobs/{job_id}`" + `, not ` + "`/v1/projects/{project_key}/jobs/{job_id}`" + `) since a job ID alone is already globally unique and sufficient to look up.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getJob)

	huma.Register(api, huma.Operation{
		OperationID: "cancel-job",
		Method:      http.MethodPost,
		Path:        "/v1/jobs/{job_id}/cancel",
		Summary:     "Cancel a running or queued job",
		Tags:        []string{"Jobs"},
		Description: `Marks a job as cancelling. If the job is still queued it is cancelled immediately. If a worker is already running it, the worker will detect the flag on its next heartbeat and stop cooperatively.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.cancelJob)

	huma.Register(api, huma.Operation{
		OperationID: "list-job-annotations",
		Method:      http.MethodGet,
		Path:        "/v1/jobs/{job_id}/annotations",
		Summary:     "List annotations produced by a predict job",
		Tags:        []string{"Jobs"},
		Description: `Returns all annotations that were written by a specific predict job (source: "ai_assist", job_id matches). Use this to display only the prediction results from one run without mixing in manually drawn ground-truth annotations.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listJobAnnotations)

	huma.Register(api, huma.Operation{
		OperationID: "get-job-metrics-history",
		Method:      http.MethodGet,
		Path:        "/v1/jobs/{job_id}/metrics",
		Summary:     "Get per-epoch metrics history for a training job",
		Tags:        []string{"Jobs"},
		Description: `Returns every epoch's metrics snapshot (mAP50, loss, precision, recall, etc.) stored during training, ordered by epoch ascending. Use this to render a full learning curve after the page is refreshed — the WebSocket stream carries the same data in real time while the job runs.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getJobMetrics)

	huma.Register(api, huma.Operation{
		OperationID: "list-model-versions",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/models",
		Summary:     "List model versions for a project",
		Tags:        []string{"Model Versions"},
		Description: `Lists every trained model version for a project, newest first — both versions produced by a completed training job and ones brought in via use-pretrained-model or the direct .pt import route (` + "`POST /v1/projects/{projectKey}/models/import`" + `, worker_handler.go). Each entry includes its metrics (mAP50, precision, recall, etc. — whatever the training run reported) and which job (if any) produced it.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listModelVersions)

	huma.Register(api, huma.Operation{
		OperationID: "list-workers",
		Method:      http.MethodGet,
		Path:        "/v1/workers",
		Summary:     "List all workers (admin)",
		Tags:        []string{"Workers"},
		Description: `Lists every GPU worker that has ever registered against the system-wide worker API, with its live ` + "`status`" + ` (idle/busy) and last-heartbeat time — this is the admin-facing view of training capacity, not scoped to any one project since a worker isn't tied to a specific project. Not actually enforced admin-only in the handler itself (unlike e.g. admin-list-edges), but treated as an admin-facing screen by convention.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listWorkers)

	huma.Register(api, huma.Operation{
		OperationID: "create-worker",
		Method:      http.MethodPost,
		Path:        "/v1/workers",
		Summary:     "Register a worker (admin)",
		Tags:        []string{"Workers"},
		Description: `Manually registers a worker record via the JWT-authenticated admin API. In practice this is rarely used directly — workers normally self-register via the separate SERVICE_TOKEN-authenticated ` + "`POST /v1/workers/register`" + ` route when they start up (worker_handler.go); this endpoint exists mainly for manual/administrative bookkeeping.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createWorker)

	huma.Register(api, huma.Operation{
		OperationID: "delete-worker",
		Method:      http.MethodDelete,
		Path:        "/v1/workers/{worker_id}",
		Summary:     "Delete a worker (admin)",
		Tags:        []string{"Workers"},
		Description: `Removes a worker's record. This is bookkeeping only — it does not stop the actual worker process, and if that process is still running and polling for jobs, it will simply re-register itself on its next call, undoing the deletion. Use this to clean up records for workers that are permanently decommissioned.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.deleteWorker)

	// Pre-trained model library
	huma.Register(api, huma.Operation{
		OperationID: "list-pretrained-models",
		Method:      http.MethodGet,
		Path:        "/v1/models/pretrained",
		Summary:     "List pre-trained model library",
		Tags:        []string{"Pretrained Models"},
		Description: `Lists the shared library of ready-made models available to copy into any project (system-wide, not project-scoped) — e.g. general-purpose object detectors a team can start from instead of training from scratch. Each entry carries its own reported metrics and label set for browsing before committing to one.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listPretrained)

	huma.Register(api, huma.Operation{
		OperationID: "get-pretrained-model",
		Method:      http.MethodGet,
		Path:        "/v1/models/pretrained/{model_id}",
		Summary:     "Get a pre-trained model by ID",
		Tags:        []string{"Pretrained Models"},
		Description: `Fetches one library model's full details by ID. Returns 404 if it doesn't exist (including if it was soft-marked inactive — inactive models don't 404 in list-pretrained-models by omission, they simply aren't listed, but direct-by-ID lookup here still resolves them).`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getPretrained)

	huma.Register(api, huma.Operation{
		OperationID: "create-pretrained-model",
		Method:      http.MethodPost,
		Path:        "/v1/models/pretrained",
		Summary:     "Add a model to the library (admin)",
		Tags:        []string{"Pretrained Models"},
		Description: `Adds a new entry to the shared pre-trained model library. This registers the metadata (name, metrics, architecture, label list) — it does not itself handle uploading the model weight file; ` + "`storage_key`" + `/` + "`storage_bucket`" + ` in the request body must already point at an object that exists in MinIO. New entries are created active (` + "`is_active: true`" + `) by default, meaning they immediately show up in list-pretrained-models.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createPretrained)

	huma.Register(api, huma.Operation{
		OperationID: "use-pretrained-model",
		Method:      http.MethodPost,
		Path:        "/v1/models/pretrained/{model_id}/use",
		Summary:     "Copy a library model into a project",
		Tags:        []string{"Pretrained Models"},
		Description: `Copies a library model into a project as a new model version (` + "`is_pretrained: true`" + ` on the resulting record), ready to use for prediction or as a starting point, without running any training job. This is a metadata copy pointing at the same underlying weight file in storage — it does not duplicate the actual model file in MinIO.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.usePretrained)
}

func (h *ModelHandler) callerFromCtx(ctx context.Context) (*domain.TokenClaims, projectuc.Caller, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, projectuc.Caller{}, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	return claims, caller, nil
}

func (h *ModelHandler) createJob(ctx context.Context, input *CreateJobInput) (*JobOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionCreate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}

	jobType := input.Body.JobType
	if jobType == "" {
		jobType = "train_detect"
	}

	// Validate dataset exists (unless job type doesn't require one)
	if jobType != "predict_video" && input.Body.DatasetID != "" {
		ds, err := h.mediaUC.GetDataset(ctx, input.Body.DatasetID)
		if err != nil || ds == nil {
			return nil, huma.Error422UnprocessableEntity("dataset not found")
		}
	} else if jobType != "predict_video" && input.Body.DatasetID == "" {
		return nil, huma.Error422UnprocessableEntity("dataset_id is required")
	}
	imageIDs, imageErr := h.validatePredictImageIDs(ctx, jobType, input.Body.DatasetID, input.Body.ImageIDs)
	if imageErr != nil {
		return nil, imageErr
	}
	epochs := input.Body.Epochs
	if epochs <= 0 {
		epochs = 100
	}
	modelSize := input.Body.ModelSize
	if modelSize == "" {
		modelSize = "n"
	}
	confidence := input.Body.Confidence
	if confidence <= 0 {
		confidence = 0.5
	}

	j, err := h.modelUC.CreateJob(ctx, modeluc.CreateJobParams{
		ProjectID:       p.ID,
		DatasetID:       input.Body.DatasetID,
		JobType:         jobType,
		Epochs:          epochs,
		ModelSize:       modelSize,
		ModelVersionID:  input.Body.ModelVersionID,
		Confidence:      confidence,
		SaveAnnotations: input.Body.SaveAnnotations,
		ImageIDs:        imageIDs,
		CreatedBy:       caller.UserID,
	})
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to create job")
	}
	out := &JobOutput{}
	out.Body.Data = j
	return out, nil
}

func (h *ModelHandler) listJobs(ctx context.Context, input *ListJobsInput) (*ListJobsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionRead); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	jobs, err := h.modelUC.ListJobs(ctx, p.ID, input.Status)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list jobs")
	}
	if jobs == nil {
		jobs = []domain.TrainingJob{}
	}
	for i := range jobs {
		if err := refreshJobArtifactURLs(ctx, h.storage, h.bucket, &jobs[i]); err != nil {
			return nil, huma.Error500InternalServerError("cannot prepare job artifact downloads")
		}
	}
	out := &ListJobsOutput{}
	out.Body.Data = jobs
	return out, nil
}

func (h *ModelHandler) cancelJob(ctx context.Context, input *JobByIDInput) (*struct{}, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	j, err := h.modelUC.GetJob(ctx, input.JobID)
	if err != nil {
		if err == modeluc.ErrNotFound {
			return nil, huma.Error404NotFound("job not found")
		}
		return nil, huma.Error500InternalServerError("failed to get job")
	}
	if !caller.IsAdmin {
		if err := h.projectUC.Authorize(ctx, j.ProjectID, caller, domain.ProjectActionUpdate); err != nil {
			return nil, huma.Error403Forbidden("access denied")
		}
	}
	if j.Status == domain.JobStatusCompleted || j.Status == domain.JobStatusFailed {
		return nil, huma.Error422UnprocessableEntity("job already finished")
	}
	if err := h.modelUC.CancelJob(ctx, input.JobID); err != nil {
		return nil, huma.Error500InternalServerError("failed to cancel job")
	}
	return nil, nil
}

func (h *ModelHandler) getJob(ctx context.Context, input *JobByIDInput) (*JobOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	j, err := h.modelUC.GetJob(ctx, input.JobID)
	if err != nil {
		if err == modeluc.ErrNotFound {
			return nil, huma.Error404NotFound("job not found")
		}
		return nil, huma.Error500InternalServerError("failed to get job")
	}
	if !caller.IsAdmin {
		if err := h.projectUC.Authorize(ctx, j.ProjectID, caller, domain.ProjectActionRead); err != nil {
			return nil, huma.Error403Forbidden("access denied")
		}
	}
	copyJob := *j
	if err := refreshJobArtifactURLs(ctx, h.storage, h.bucket, &copyJob); err != nil {
		return nil, huma.Error500InternalServerError("cannot prepare job artifact downloads")
	}
	out := &JobOutput{}
	out.Body.Data = &copyJob
	return out, nil
}

type ListJobAnnotationsOutput struct {
	Body struct {
		Data []domain.Annotation `json:"data"`
	}
}

type JobMetricsOutput struct {
	Body struct {
		Data []domain.JobMetricsEntry `json:"data"`
	}
}

func (h *ModelHandler) listJobAnnotations(ctx context.Context, input *JobByIDInput) (*ListJobAnnotationsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	j, err := h.modelUC.GetJob(ctx, input.JobID)
	if err != nil {
		if err == modeluc.ErrNotFound {
			return nil, huma.Error404NotFound("job not found")
		}
		return nil, huma.Error500InternalServerError("failed to get job")
	}
	if !caller.IsAdmin {
		if err := h.projectUC.Authorize(ctx, j.ProjectID, caller, domain.ProjectActionRead); err != nil {
			return nil, huma.Error403Forbidden("access denied")
		}
	}
	// A predict/predict_video job created without save_annotations=true (the
	// Model Testing tab's "Test" button — see CreateJobInput.SaveAnnotations)
	// never wrote to the dataset's real annotation store; its detections only
	// exist in the job's own Result JSON (predict.py's non-persisting
	// branch). Reading mediaUC in that case would just return nothing, or
	// worse, another job's/manual annotations that happen to share an image.
	if (j.JobType == "predict" || j.JobType == "predict_video") && !jobRequestedSaveAnnotations(j) {
		out := &ListJobAnnotationsOutput{}
		out.Body.Data = testAnnotationsFromResult(j)
		return out, nil
	}

	anns, err := h.mediaUC.GetAnnotationsByJobID(ctx, input.JobID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list annotations")
	}
	if anns == nil {
		anns = []domain.Annotation{}
	}
	out := &ListJobAnnotationsOutput{}
	out.Body.Data = anns
	return out, nil
}

// jobRequestedSaveAnnotations reads the save_annotations flag a predict job
// was created with, from its stored request Payload — mirrors
// buildJobPayload's own read of the same field in worker_handler.go.
func jobRequestedSaveAnnotations(j *domain.TrainingJob) bool {
	if j.Payload == nil || len(*j.Payload) == 0 {
		return false
	}
	var stored struct {
		SaveAnnotations bool `json:"save_annotations"`
	}
	_ = json.Unmarshal(*j.Payload, &stored)
	return stored.SaveAnnotations
}

// testAnnotationsFromResult decodes the {"annotations": [...]} shape
// predict.py returns in its job result when it didn't persist anything (see
// predict_job's save_annotations=false branch) into domain.Annotation.
func testAnnotationsFromResult(j *domain.TrainingJob) []domain.Annotation {
	out := []domain.Annotation{}
	if j.Result == nil || len(*j.Result) == 0 {
		return out
	}
	var parsed struct {
		Annotations []struct {
			ID        string       `json:"id"`
			ImageID   string       `json:"image_id"`
			JobID     string       `json:"job_id"`
			LabelID   string       `json:"label_id"`
			LabelName string       `json:"label_name"`
			BBox      *domain.BBox `json:"bbox"`
		} `json:"annotations"`
	}
	if err := json.Unmarshal(*j.Result, &parsed); err != nil {
		return out
	}
	for _, a := range parsed.Annotations {
		ann := domain.Annotation{
			ID:        a.ID,
			ImageID:   a.ImageID,
			LabelName: a.LabelName,
			BBox:      a.BBox,
			Source:    "ai_assist",
		}
		if a.LabelID != "" {
			labelID := a.LabelID
			ann.LabelID = &labelID
		}
		if a.JobID != "" {
			jobID := a.JobID
			ann.JobID = &jobID
		}
		out = append(out, ann)
	}
	return out
}

func (h *ModelHandler) getJobMetrics(ctx context.Context, input *JobByIDInput) (*JobMetricsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	j, err := h.modelUC.GetJob(ctx, input.JobID)
	if err != nil {
		if err == modeluc.ErrNotFound {
			return nil, huma.Error404NotFound("job not found")
		}
		return nil, huma.Error500InternalServerError("failed to get job")
	}
	if !caller.IsAdmin {
		if err := h.projectUC.Authorize(ctx, j.ProjectID, caller, domain.ProjectActionRead); err != nil {
			return nil, huma.Error403Forbidden("access denied")
		}
	}
	entries, err := h.modelUC.ListJobMetrics(ctx, input.JobID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to fetch metrics history")
	}
	if entries == nil {
		entries = []domain.JobMetricsEntry{}
	}
	out := &JobMetricsOutput{}
	out.Body.Data = entries
	return out, nil
}

func (h *ModelHandler) createWorker(ctx context.Context, input *CreateWorkerInput) (*CreateWorkerOutput, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	w, err := h.modelUC.RegisterWorker(ctx, input.Body.WorkerKey, input.Body.WorkerType)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to register worker")
	}
	out := &CreateWorkerOutput{}
	out.Body.Data = *w
	return out, nil
}

func (h *ModelHandler) listWorkers(ctx context.Context, _ *struct{}) (*ListWorkersOutput, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	workers, err := h.modelUC.ListWorkers(ctx)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list workers")
	}
	if workers == nil {
		workers = []domain.Worker{}
	}
	out := &ListWorkersOutput{}
	out.Body.Data = workers
	return out, nil
}

func (h *ModelHandler) deleteWorker(ctx context.Context, input *DeleteWorkerInput) (*struct{}, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.modelUC.DeleteWorker(ctx, input.WorkerID); err != nil {
		return nil, huma.Error500InternalServerError("failed to delete worker")
	}
	return nil, nil
}

func (h *ModelHandler) listModelVersions(ctx context.Context, input *ListModelVersionsInput) (*ListModelVersionsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionRead); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	versions, err := h.modelUC.ListModelVersions(ctx, p.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list model versions")
	}
	if versions == nil {
		versions = []domain.ModelVersion{}
	}
	out := &ListModelVersionsOutput{}
	out.Body.Data = versions
	return out, nil
}

// ── Pretrained model library handlers ─────────────────────────────────────────

func (h *ModelHandler) listPretrained(ctx context.Context, _ *struct{}) (*ListPretrainedOutput, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	models, err := h.modelUC.ListPretrainedModels(ctx)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list models")
	}
	if models == nil {
		models = []domain.PretrainedModel{}
	}
	out := &ListPretrainedOutput{}
	out.Body.Data = models
	return out, nil
}

func (h *ModelHandler) getPretrained(ctx context.Context, input *PretrainedByIDInput) (*PretrainedOutput, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	m, err := h.modelUC.GetPretrainedModel(ctx, input.ModelID)
	if err == modeluc.ErrNotFound {
		return nil, huma.Error404NotFound("model not found")
	}
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to get model")
	}
	out := &PretrainedOutput{}
	out.Body.Data = m
	return out, nil
}

func (h *ModelHandler) createPretrained(ctx context.Context, input *CreatePretrainedInput) (*PretrainedOutput, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_ = claims
	m := &domain.PretrainedModel{
		Name:         input.Body.Name,
		Description:  input.Body.Description,
		Category:     input.Body.Category,
		Labels:       input.Body.Labels,
		Architecture: input.Body.Architecture,
		Map50:        input.Body.Map50,
		Map5095:      input.Body.Map5095,
		Precision:    input.Body.Precision,
		Recall:       input.Body.Recall,
		TrainedOn:    input.Body.TrainedOn,
		ImgSize:      input.Body.ImgSize,
		IsActive:     true,
	}
	if err := h.modelUC.CreatePretrainedModel(ctx, m); err != nil {
		return nil, huma.Error500InternalServerError("failed to create model")
	}
	out := &PretrainedOutput{}
	out.Body.Data = m
	return out, nil
}

func (h *ModelHandler) usePretrained(ctx context.Context, input *UsePretrainedInput) (*UsePretrainedOutput, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	mv, err := h.modelUC.UsePretrainedModel(ctx, input.ModelID, input.Body.ProjectID)
	if err == modeluc.ErrNotFound {
		return nil, huma.Error404NotFound("model not found")
	}
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to use model")
	}
	out := &UsePretrainedOutput{}
	out.Body.Data = mv
	return out, nil
}

// maxPredictImageIDs bounds a scoped predict job (the ids travel in the job payload).
const maxPredictImageIDs = 500

// validatePredictImageIDs checks that a scoped predict job only names images of its own dataset, so a
// caller cannot make the worker download another project's image.
func (h *ModelHandler) validatePredictImageIDs(ctx context.Context, jobType, datasetID string, ids []string) ([]string, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	if jobType != "predict" {
		return nil, huma.Error422UnprocessableEntity("image_ids is only valid for predict jobs")
	}
	if len(ids) > maxPredictImageIDs {
		return nil, huma.Error422UnprocessableEntity("image_ids has too many entries")
	}
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if seen[id] {
			continue
		}
		seen[id] = true
		img, err := h.mediaUC.GetImage(ctx, id)
		if err != nil || img == nil || img.DatasetID != datasetID {
			return nil, huma.Error422UnprocessableEntity("image_ids contains an image that is not in the dataset")
		}
		out = append(out, id)
	}
	return out, nil
}
