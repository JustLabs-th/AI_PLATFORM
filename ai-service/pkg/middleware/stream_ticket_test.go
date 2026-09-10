package middleware

import (
	"ai-service/internal/domain"
	"testing"
	"time"
)

func TestStreamTicketIsPathBoundAndSingleUse(t *testing.T) {
	manager := NewStreamTicketManager(30 * time.Second)
	claims := &domain.TokenClaims{UserID: "user-1", EmployeeID: "EMP001"}
	ticket, err := manager.Issue(claims, "/v1/jobs/job-1/stream")
	if err != nil {
		t.Fatal(err)
	}

	if _, ok := manager.Consume(ticket, "/v1/jobs/job-2/stream"); ok {
		t.Fatal("ticket should not authorize a different stream path")
	}
	if _, ok := manager.Consume(ticket, "/v1/jobs/job-1/stream"); ok {
		t.Fatal("a failed path check must still consume the ticket")
	}
}

func TestStreamTicketExpires(t *testing.T) {
	now := time.Date(2026, 9, 10, 0, 0, 0, 0, time.UTC)
	manager := NewStreamTicketManager(30 * time.Second)
	manager.now = func() time.Time { return now }
	ticket, err := manager.Issue(&domain.TokenClaims{UserID: "user-1"}, "/v1/deployments/dep-1/stream")
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(31 * time.Second)
	if _, ok := manager.Consume(ticket, "/v1/deployments/dep-1/stream"); ok {
		t.Fatal("expired ticket should be rejected")
	}
}

func TestStreamTicketRejectsUnrecognizedPath(t *testing.T) {
	manager := NewStreamTicketManager(30 * time.Second)
	if _, err := manager.Issue(&domain.TokenClaims{UserID: "user-1"}, "/v1/projects/project-1/stream"); err != ErrInvalidStreamPath {
		t.Fatalf("got %v, want ErrInvalidStreamPath", err)
	}
}
