package model

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"time"
)

var ErrNotFound = errors.New("not found")

// DefaultJobLease is how long a claimed job stays with its worker without a
// renewal. Workers heartbeat every 30 s, so this tolerates a few missed beats.
const DefaultJobLease = 3 * time.Minute

// MaxJobAttempts caps how often an expired job is requeued before it fails.
const MaxJobAttempts = 3

type UseCase struct {
	repo  repository.ModelRepository
	lease time.Duration
}

func New(repo repository.ModelRepository) *UseCase {
	return &UseCase{repo: repo, lease: DefaultJobLease}
}

// SetJobLease overrides the job lease (JOB_LEASE_SECONDS); non-positive is ignored.
func (uc *UseCase) SetJobLease(d time.Duration) {
	if d > 0 {
		uc.lease = d
	}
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
	ImageIDs        []string // for predict jobs: only these dataset images (empty = all)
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
		"image_ids":        p.ImageIDs,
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

// ClaimNextJobs claims queued jobs under a lease. requestID should be stable
// across a worker's retries of the same pull so a lost response is replayed.
func (uc *UseCase) ClaimNextJobs(ctx context.Context, workerID, requestID string, jobTypes []string, maxJobs int) ([]domain.TrainingJob, error) {
	return uc.repo.ClaimNextJobs(ctx, workerID, requestID, jobTypes, maxJobs, uc.lease)
}

// RenewJobLeases keeps a worker's held jobs alive. runningJobIDs nil means an
// older worker that doesn't report them: renew everything it holds.
func (uc *UseCase) RenewJobLeases(ctx context.Context, workerID string, runningJobIDs []string) error {
	return uc.repo.RenewJobLeases(ctx, workerID, runningJobIDs, runningJobIDs == nil, uc.lease)
}

// UpdateJobProgress records progress (and renews the lease) for a held job.
// A report for a job that is no longer held is ignored.
func (uc *UseCase) UpdateJobProgress(ctx context.Context, id string, progress int, message string, metrics []byte) error {
	held, err := uc.repo.UpdateJobProgress(ctx, id, progress, message, metrics, uc.lease)
	if err != nil || !held {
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

// FailJob ends a non-terminal job (cancelling ones end as cancelled). It
// reports whether the job changed; a terminal job is left as it is.
func (uc *UseCase) FailJob(ctx context.Context, id, errMsg string) (bool, error) {
	return uc.repo.FailJob(ctx, id, errMsg)
}

// requeueSafe says whether a job can simply be run again after its worker was
// lost. Jobs that write into a dataset as they go (auto-label predict,
// augmentation) would duplicate what the lost run already wrote.
func requeueSafe(j domain.TrainingJob) bool {
	switch j.JobType {
	case "train_detect", "train_verify", "infer_test", "predict_video":
		return true
	case "predict":
		var p struct {
			SaveAnnotations bool `json:"save_annotations"`
		}
		if j.Payload != nil {
			_ = json.Unmarshal(*j.Payload, &p)
		}
		return !p.SaveAnnotations
	default:
		return false
	}
}

// SweepExpiredLeases requeues or closes jobs whose worker stopped renewing.
func (uc *UseCase) SweepExpiredLeases(ctx context.Context) (requeued, closed int, err error) {
	jobs, err := uc.repo.ListExpiredJobLeases(ctx, 100)
	if err != nil {
		return 0, 0, err
	}
	for _, j := range jobs {
		switch {
		case j.Status == domain.JobStatusRunning && j.Attempts < MaxJobAttempts && requeueSafe(j):
			ok, err := uc.repo.RequeueExpiredJob(ctx, j.ID,
				fmt.Sprintf("requeued: worker stopped responding (attempt %d of %d)", j.Attempts, MaxJobAttempts))
			if err != nil {
				return requeued, closed, err
			}
			if ok {
				requeued++
			}
		default:
			msg := "worker stopped responding"
			switch {
			case j.Status == domain.JobStatusCancelling:
				msg = "cancelled (worker stopped responding before confirming)"
			case !requeueSafe(j):
				msg = "worker stopped responding; not retried automatically because this job writes into the dataset as it runs - check the dataset, then start it again"
			case j.Attempts >= MaxJobAttempts:
				msg = fmt.Sprintf("worker stopped responding on %d attempts", j.Attempts)
			}
			ok, err := uc.repo.CloseExpiredJob(ctx, j.ID, msg)
			if err != nil {
				return requeued, closed, err
			}
			if ok {
				closed++
			}
		}
	}
	return requeued, closed, nil
}

// RunLeaseSweeper sweeps expired job leases every interval until ctx ends.
func (uc *UseCase) RunLeaseSweeper(ctx context.Context, interval time.Duration) {
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			requeued, closed, err := uc.SweepExpiredLeases(ctx)
			if err != nil {
				log.Printf("job lease sweep failed: %v", err)
			} else if requeued+closed > 0 {
				log.Printf("job lease sweep: requeued=%d closed=%d", requeued, closed)
			}
		}
	}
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
// It reports whether the job moved to completed (false = it was not held,
// e.g. a repeated /complete).
func (uc *UseCase) CompleteJobOnly(ctx context.Context, jobID string, result []byte, metrics []byte) (bool, error) {
	return uc.repo.CompleteJob(ctx, jobID, result, metrics)
}

// CompleteJobWithVersion completes a held training job and creates its model
// version atomically. false means the job was not held (already completed,
// failed or reclaimed) and nothing was created.
func (uc *UseCase) CompleteJobWithVersion(ctx context.Context, p CompleteJobParams) (bool, error) {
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
		StorageKey:     storageKeyPtr,
		StorageBucket:  &bucketPtr,
		OnnxKey:        onnxKeyPtr,
		Metrics:        metricsPtr,
		IsPretrained:   false,
		TaskType:       p.TaskType,
		OutputMetadata: domain.RawJSON(p.OutputMetadata),
	}
	return uc.repo.CompleteJobWithVersion(ctx, p.JobID, p.Result, p.Metrics, mv)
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
