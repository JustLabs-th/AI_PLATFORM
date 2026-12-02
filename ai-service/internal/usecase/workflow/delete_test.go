package workflow

import (
	"ai-service/internal/domain"
	"context"
	"errors"
	"testing"
)

func TestDeleteWorkflow(t *testing.T) {
	cases := []struct {
		name            string
		live, total     int
		deleteSucceeds  bool
		wantOutcome     DeleteOutcome
		wantErr         error
		wantDeleteCalls int
		wantStatus      string
	}{
		{name: "never deployed is deleted", deleteSucceeds: true, wantOutcome: OutcomeDeleted, wantDeleteCalls: 1},
		{name: "only removed deployments is archived, not deleted", total: 2, wantOutcome: OutcomeArchived, wantStatus: domain.WorkflowStatusArchived},
		{name: "a live deployment blocks everything", live: 1, total: 1, wantErr: ErrHasLiveDeployments},
		{name: "a deployment that appears mid-delete falls back to archive", deleteSucceeds: false, wantOutcome: OutcomeArchived, wantDeleteCalls: 1, wantStatus: domain.WorkflowStatusArchived},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := newFakeRepo()
			repo.liveDeployments, repo.totalDeployments, repo.deleteSucceeds = tc.live, tc.total, tc.deleteSucceeds
			uc := New(repo)

			got, err := uc.DeleteWorkflow(context.Background(), "wf-1", "user-1")

			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
			if got != tc.wantOutcome {
				t.Errorf("outcome = %q, want %q", got, tc.wantOutcome)
			}
			if repo.deleteCalls != tc.wantDeleteCalls {
				t.Errorf("hard delete attempted %d times, want %d", repo.deleteCalls, tc.wantDeleteCalls)
			}
			if repo.statusSet != tc.wantStatus {
				t.Errorf("status set = %q, want %q", repo.statusSet, tc.wantStatus)
			}
		})
	}
}
