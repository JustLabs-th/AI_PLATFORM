package http

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	modeluc "ai-service/internal/usecase/model"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/middleware"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

type videoJobRepo struct{ repository.ModelRepository }

func (videoJobRepo) GetJobByID(context.Context, string) (*domain.TrainingJob, error) {
	return &domain.TrainingJob{ID: "job-1", ProjectID: "project-1", JobType: "predict_video", Metrics: []byte(`{"annotatedVideoKey":"models/job-1/result.mp4"}`)}, nil
}

type videoMemberRepo struct {
	repository.ProjectRepository
	allowed bool
}

func (r videoMemberRepo) GetMember(context.Context, string, string) (*domain.ProjectMember, error) {
	if r.allowed {
		return &domain.ProjectMember{Role: domain.ProjectRoleMember}, nil
	}
	return nil, nil
}

func TestVideoURLIsSignedOnlyAfterJobAuthorization(t *testing.T) {
	for _, tc := range []struct {
		name                                  string
		authenticated, admin, member, allowed bool
	}{
		{"anonymous", false, false, false, false},
		{"other project", true, false, false, false},
		{"viewer", true, false, true, true},
		{"admin", true, true, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			signer := &testArtifactSigner{}
			h := ModelHandler{modelUC: modeluc.New(videoJobRepo{}), projectUC: projectuc.New(videoMemberRepo{allowed: tc.member}), storage: signer, bucket: "private-bucket"}
			ctx := context.Background()
			if tc.authenticated {
				ctx = context.WithValue(ctx, middleware.ClaimsKey, &domain.TokenClaims{UserID: "user", IsAdmin: tc.admin})
			}
			_, err := h.getJob(ctx, &JobByIDInput{JobID: "job-1"})
			if (err == nil) != tc.allowed {
				t.Fatalf("authorization result does not match allowed=%v", tc.allowed)
			}
			if !tc.allowed && signer.calls != 0 {
				t.Fatal("unauthorized request reached signer")
			}
			if tc.allowed && signer.calls != 1 {
				t.Fatal("authorized request did not get signed URL")
			}
		})
	}
}

type testArtifactSigner struct {
	calls int
	fail  bool
}

func (s *testArtifactSigner) PresignedGetURL(_ context.Context, bucket, key string, ttl int) (string, error) {
	s.calls++
	if s.fail {
		return "", errors.New("signing failed")
	}
	return "https://objects.example.test/" + bucket + "/" + key + "?signed=fresh", nil
}

func TestRefreshVideoResultKeepsOldContractWithoutPersistingURLs(t *testing.T) {
	original := []byte(`{"annotatedVideoKey":"models/job-1/result.mp4","annotatedVideoUrl":"http://old.invalid/public.mp4"}`)
	job := domain.TrainingJob{ID: "job-1", JobType: "predict_video", Metrics: append([]byte(nil), original...), Result: &original}
	signer := &testArtifactSigner{}
	if err := refreshJobArtifactURLs(context.Background(), signer, "private-bucket", &job); err != nil {
		t.Fatal(err)
	}
	for _, raw := range [][]byte{job.Metrics, *job.Result} {
		var result map[string]string
		if err := json.Unmarshal(raw, &result); err != nil {
			t.Fatal(err)
		}
		if result["annotatedVideoKey"] != "models/job-1/result.mp4" || !strings.Contains(result["annotatedVideoUrl"], "signed=fresh") {
			t.Fatal("video response contract lost")
		}
	}
	if strings.Contains(string(original), "signed=fresh") {
		t.Fatal("persisted result was mutated")
	}
}

func TestVideoResultRejectsOtherJobsAndSigningFailure(t *testing.T) {
	for _, tc := range []struct {
		key  string
		fail bool
	}{
		{"models/other-job/result.mp4", false}, {"models/job-1/result.mp4", true},
	} {
		raw, _ := json.Marshal(map[string]string{"annotatedVideoKey": tc.key})
		job := domain.TrainingJob{ID: "job-1", JobType: "predict_video", Metrics: raw}
		signer := &testArtifactSigner{fail: tc.fail}
		if err := refreshJobArtifactURLs(context.Background(), signer, "private-bucket", &job); err == nil {
			t.Fatal("unsafe result accepted")
		}
		if !tc.fail && signer.calls != 0 {
			t.Fatal("unauthorized key reached signer")
		}
	}
}
