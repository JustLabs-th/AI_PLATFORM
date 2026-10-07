package model

import (
	"context"
	"strings"
	"testing"
	"time"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
)

type leaseRepo struct {
	repository.ModelRepository
	expired  []domain.TrainingJob
	requeued map[string]string
	closed   map[string]string
	renewAll *bool
	renewIDs []string
}

func (r *leaseRepo) ListExpiredJobLeases(context.Context, int) ([]domain.TrainingJob, error) {
	return r.expired, nil
}

func (r *leaseRepo) RequeueExpiredJob(_ context.Context, id, msg string) (bool, error) {
	r.requeued[id] = msg
	return true, nil
}

func (r *leaseRepo) CloseExpiredJob(_ context.Context, id, msg string) (bool, error) {
	r.closed[id] = msg
	return true, nil
}

func (r *leaseRepo) RenewJobLeases(_ context.Context, _ string, ids []string, all bool, _ time.Duration) error {
	r.renewAll, r.renewIDs = &all, ids
	return nil
}

func job(id, jobType, status string, attempts int, payload string) domain.TrainingJob {
	p := []byte(payload)
	return domain.TrainingJob{ID: id, JobType: jobType, Status: status, Attempts: attempts, Payload: &p}
}

func TestSweepRequeuesOnlySafeJobsUnderTheAttemptCap(t *testing.T) {
	repo := &leaseRepo{
		requeued: map[string]string{}, closed: map[string]string{},
		expired: []domain.TrainingJob{
			job("train", "train_detect", "running", 1, `{}`),
			job("test-predict", "predict", "running", 1, `{"save_annotations":false}`),
			job("autolabel", "predict", "running", 1, `{"save_annotations":true}`),
			job("augment", "augment_detect", "running", 1, `{}`),
			job("tired", "train_detect", "running", MaxJobAttempts, `{}`),
			job("cancel", "train_detect", "cancelling", 1, `{}`),
		},
	}
	requeued, closed, err := New(repo).SweepExpiredLeases(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if requeued != 2 || closed != 4 {
		t.Fatalf("requeued=%d closed=%d", requeued, closed)
	}
	for _, id := range []string{"train", "test-predict"} {
		if _, ok := repo.requeued[id]; !ok {
			t.Errorf("%s not requeued", id)
		}
	}
	if !strings.Contains(repo.closed["autolabel"], "writes into the dataset") ||
		!strings.Contains(repo.closed["augment"], "writes into the dataset") {
		t.Errorf("dataset-writing jobs must be closed with an explanation: %v", repo.closed)
	}
	if !strings.Contains(repo.closed["tired"], "3 attempts") {
		t.Errorf("attempt cap message = %q", repo.closed["tired"])
	}
	if !strings.HasPrefix(repo.closed["cancel"], "cancelled") {
		t.Errorf("cancelling job message = %q", repo.closed["cancel"])
	}
}

func TestRenewFromOlderWorkersRenewsEverythingItHolds(t *testing.T) {
	repo := &leaseRepo{}
	uc := New(repo)
	_ = uc.RenewJobLeases(context.Background(), "w", nil)
	if repo.renewAll == nil || !*repo.renewAll {
		t.Fatal("nil running list (old worker) must renew all held jobs")
	}
	_ = uc.RenewJobLeases(context.Background(), "w", []string{})
	if *repo.renewAll || len(repo.renewIDs) != 0 {
		t.Fatal("an empty running list must renew nothing")
	}
}
