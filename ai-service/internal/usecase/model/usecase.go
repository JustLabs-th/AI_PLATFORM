package model

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"context"
	"encoding/json"
	"errors"
)

var ErrNotFound = errors.New("not found")

type UseCase struct {
	repo repository.ModelRepository
}

func New(repo repository.ModelRepository) *UseCase {
	return &UseCase{repo: repo}
}

type CreateJobParams struct {
	ProjectID       string
	DatasetID       string
	JobType         string
	Epochs          int
	ModelSize       string  // n | s | m | l | x
	ModelVersionID  string  // for predict jobs
	Confidence      float64 // for predict jobs
	VideoKey        string  // for predict_video jobs: S3 key of the uploaded video
	SaveAnnotations bool    // for predict jobs: persist detections as dataset annotations vs test-only
	CreatedBy       string
}

func (uc *UseCase) CreateJob(ctx context.Context, p CreateJobParams) (*domain.TrainingJob, error) {
	payload, _ := json.Marshal(map[string]any{
		"epochs":           p.Epochs,
		"model_size":       p.ModelSize,
		"model_version_id": p.ModelVersionID,
		"confidence":       p.Confidence,
		"video_key":        p.VideoKey,
		"save_annotations": p.SaveAnnotations,
	})
	raw := []byte(payload)
	var datasetIDPtr *string
	if p.DatasetID != "" {
		datasetIDPtr = &p.DatasetID
	}
	j := &domain.TrainingJob{
		ProjectID: p.ProjectID,
		DatasetID: datasetIDPtr,
		JobType:   p.JobType,
		Payload:   &raw,
		CreatedBy: &p.CreatedBy,
	}
	if err := uc.repo.CreateJob(ctx, j); err != nil {
		return nil, err
	}
	return j, nil
}

func (uc *UseCase) GetJob(ctx context.Context, id string) (*domain.TrainingJob, error) {
	j, err := uc.repo.GetJobByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if j == nil {
		return nil, ErrNotFound
	}
	return j, nil
}

func (uc *UseCase) ListJobs(ctx context.Context, projectID, status string) ([]domain.TrainingJob, error) {
	return uc.repo.ListJobs(ctx, projectID, status)
}

func (uc *UseCase) ListModelVersions(ctx context.Context, projectID string) ([]domain.ModelVersion, error) {
	return uc.repo.ListModelVersions(ctx, projectID)
}

func (uc *UseCase) GetModelVersion(ctx context.Context, id string) (*domain.ModelVersion, error) {
	return uc.repo.GetModelVersionByID(ctx, id)
}

// ── Worker operations ─────────────────────────────────────────────────────────

func (uc *UseCase) RegisterWorker(ctx context.Context, key, workerType string) (*domain.Worker, error) {
	w := &domain.Worker{WorkerKey: key, WorkerType: workerType}
	if err := uc.repo.RegisterWorker(ctx, w); err != nil {
		return nil, err
	}
	return w, nil
}

func (uc *UseCase) ListWorkers(ctx context.Context) ([]domain.Worker, error) {
	return uc.repo.ListWorkers(ctx)
}

func (uc *UseCase) DeleteWorker(ctx context.Context, id string) error {
	return uc.repo.DeleteWorker(ctx, id)
}

func (uc *UseCase) UpdateWorkerHeartbeat(ctx context.Context, id, status string) error {
	return uc.repo.UpdateWorkerHeartbeat(ctx, id, status)
}

func (uc *UseCase) ClaimNextJobs(ctx context.Context, workerID string, jobTypes []string, maxJobs int) ([]domain.TrainingJob, error) {
	return uc.repo.ClaimNextJobs(ctx, workerID, jobTypes, maxJobs)
}

func (uc *UseCase) UpdateJobProgress(ctx context.Context, id string, progress int, message string, metrics []byte) error {
	if err := uc.repo.UpdateJobStatus(ctx, id, domain.JobStatusRunning, progress, message, metrics); err != nil {
		return err
	}
	if len(metrics) > 0 {
		var m struct {
			Epoch int `json:"epoch"`
		}
		if json.Unmarshal(metrics, &m) == nil && m.Epoch > 0 {
			_ = uc.repo.InsertJobMetrics(ctx, id, m.Epoch, metrics)
		}
	}
	return nil
}

func (uc *UseCase) ListJobMetrics(ctx context.Context, jobID string) ([]domain.JobMetricsEntry, error) {
	return uc.repo.ListJobMetrics(ctx, jobID)
}

func (uc *UseCase) FailJob(ctx context.Context, id, errMsg string) error {
	return uc.repo.FailJob(ctx, id, errMsg)
}

func (uc *UseCase) CancelJob(ctx context.Context, id string) error {
	return uc.repo.CancelJob(ctx, id)
}

func (uc *UseCase) ListCancellingJobsForWorker(ctx context.Context, workerID string) ([]string, error) {
	return uc.repo.ListCancellingJobsForWorker(ctx, workerID)
}

// CompleteJobParams carries what the worker reports on job completion.
type CompleteJobParams struct {
	JobID          string
	ProjectID      string
	StorageKey     string
	OnnxKey        string
	Bucket         string
	Metrics        []byte
	Result         []byte
	TaskType       string
	OutputMetadata []byte
}

// CompleteJobOnly marks a job complete without creating a model version.
// Used for jobs that don't produce a trained model (e.g. predict/pre-label jobs).
func (uc *UseCase) CompleteJobOnly(ctx context.Context, jobID string, result []byte, metrics []byte) error {
	return uc.repo.CompleteJob(ctx, jobID, result, metrics)
}

func (uc *UseCase) CompleteJobWithVersion(ctx context.Context, p CompleteJobParams) error {
	if err := uc.repo.CompleteJob(ctx, p.JobID, p.Result, p.Metrics); err != nil {
		return err
	}

	// Determine next version number
	existing, err := uc.repo.ListModelVersions(ctx, p.ProjectID)
	if err != nil {
		return err
	}
	versionNum := len(existing) + 1

	var onnxKeyPtr *string
	if p.OnnxKey != "" {
		onnxKeyPtr = &p.OnnxKey
	}
	var storageKeyPtr *string
	if p.StorageKey != "" {
		storageKeyPtr = &p.StorageKey
	}
	bucketPtr := p.Bucket
	jobIDPtr := p.JobID
	var metricsPtr *[]byte
	if len(p.Metrics) > 0 {
		metricsPtr = &p.Metrics
	}

	mv := &domain.ModelVersion{
		JobID:          &jobIDPtr,
		ProjectID:      p.ProjectID,
		VersionNum:     versionNum,
		StorageKey:     storageKeyPtr,
		StorageBucket:  &bucketPtr,
		OnnxKey:        onnxKeyPtr,
		Metrics:        metricsPtr,
		IsPretrained:   false,
		TaskType:       p.TaskType,
		OutputMetadata: domain.RawJSON(p.OutputMetadata),
	}
	return uc.repo.CreateModelVersion(ctx, mv)
}

// ImportModelParams carries data for importing a pre-trained model.
type ImportModelParams struct {
	ProjectID      string
	Name           string
	StorageKey     string
	Bucket         string
	TaskType       string
	OutputMetadata []byte
}

// ── Pre-trained model library ─────────────────────────────────────────────────

func (uc *UseCase) ListPretrainedModels(ctx context.Context) ([]domain.PretrainedModel, error) {
	return uc.repo.ListPretrainedModels(ctx)
}

func (uc *UseCase) GetPretrainedModel(ctx context.Context, id string) (*domain.PretrainedModel, error) {
	m, err := uc.repo.GetPretrainedModelByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if m == nil {
		return nil, ErrNotFound
	}
	return m, nil
}

func (uc *UseCase) CreatePretrainedModel(ctx context.Context, m *domain.PretrainedModel) error {
	return uc.repo.CreatePretrainedModel(ctx, m)
}

// UsePretrainedModel copies a library model into a project as a model_version.
func (uc *UseCase) UsePretrainedModel(ctx context.Context, modelID, projectID string) (*domain.ModelVersion, error) {
	pm, err := uc.repo.GetPretrainedModelByID(ctx, modelID)
	if err != nil || pm == nil {
		return nil, ErrNotFound
	}
	existing, err := uc.repo.ListModelVersions(ctx, projectID)
	if err != nil {
		return nil, err
	}
	versionNum := len(existing) + 1
	name := pm.Name
	sk := pm.StorageKey
	bucket := pm.StorageBucket

	var skPtr *string
	var bucketPtr *string
	if sk != "" {
		skPtr = &sk
	}
	if bucket != "" {
		bucketPtr = &bucket
	}

	mv := &domain.ModelVersion{
		ProjectID:     projectID,
		VersionNum:    versionNum,
		Name:          &name,
		StorageKey:    skPtr,
		StorageBucket: bucketPtr,
		IsPretrained:  true,
		TaskType:      "detect",
	}
	if err := uc.repo.CreateModelVersion(ctx, mv); err != nil {
		return nil, err
	}
	return mv, nil
}

func (uc *UseCase) ImportPretrainedModel(ctx context.Context, p ImportModelParams) (*domain.ModelVersion, error) {
	existing, err := uc.repo.ListModelVersions(ctx, p.ProjectID)
	if err != nil {
		return nil, err
	}
	versionNum := len(existing) + 1
	name := p.Name
	bucket := p.Bucket
	sk := p.StorageKey

	mv := &domain.ModelVersion{
		ProjectID:      p.ProjectID,
		VersionNum:     versionNum,
		Name:           &name,
		StorageKey:     &sk,
		StorageBucket:  &bucket,
		IsPretrained:   true,
		TaskType:       p.TaskType,
		OutputMetadata: domain.RawJSON(p.OutputMetadata),
	}
	if err := uc.repo.CreateModelVersion(ctx, mv); err != nil {
		return nil, err
	}
	return mv, nil
}
