package auth

import (
	"context"
	"errors"
	"testing"

	"ai-service/internal/domain"
	"ai-service/pkg/jwt"
	"strings"
)

// CreateUser stands in for the users table: employee_id is unique even across inactive rows.
func (r *fakeAuthRepo) CreateUser(_ context.Context, u *domain.User) error {
	for _, e := range r.allUsers() {
		if e.EmployeeID == u.EmployeeID {
			return errors.New(`pq: duplicate key value violates unique constraint "users_employee_id_key"`)
		}
	}
	u.ID = "uuid-new-" + u.EmployeeID
	u.IsActive = true
	r.users = append(r.users, u)
	r.created++
	return nil
}

func (r *fakeAuthRepo) allUsers() []*domain.User { return append(r.users, r.inactive...) }

func newProvisionEnv(t *testing.T, auto bool, claims map[string]any, roles []string) *ssoEnv {
	t.Helper()
	repo := &fakeAuthRepo{}
	cfg := validSSO()
	cfg.AutoProvision = auto
	idp := &fakeIdP{identity: ident("kc-new", roles, claims)}
	sso, err := NewSSO(New(repo, nil, jwt.NewManager(strings.Repeat("test-only-jwt-secret-", 3))), cfg, idp)
	if err != nil {
		t.Fatal(err)
	}
	return &ssoEnv{sso: sso, repo: repo, idp: idp}
}

var newClaims = map[string]any{"employeeNumber": "020001", "name": "  New Person  "}

func TestAutoProvisionOffByDefaultRefusesUnknownUser(t *testing.T) {
	e := newProvisionEnv(t, false, newClaims, []string{DefaultSSORole})
	if _, outcome := e.login(t); outcome != SSOOutcomeNotRegistered {
		t.Fatalf("outcome = %q", outcome)
	}
	if e.repo.created != 0 {
		t.Fatal("a user was created with auto-provisioning off")
	}
}

func TestAutoProvisionCreatesNonAdminBoundUser(t *testing.T) {
	e := newProvisionEnv(t, true, newClaims, []string{DefaultSSORole})
	redirect, outcome := e.login(t)
	if outcome != SSOOutcomeOK {
		t.Fatalf("outcome = %q", outcome)
	}
	if fragment(t, redirect).Get("sso_ticket") == "" {
		t.Fatal("no ticket issued")
	}
	if e.repo.created != 1 || len(e.repo.users) != 1 {
		t.Fatalf("created = %d", e.repo.created)
	}
	u := e.repo.users[0]
	if u.EmployeeID != "020001" || u.Name != "New Person" {
		t.Fatalf("user = %q / %q", u.EmployeeID, u.Name)
	}
	if u.IsAdmin {
		t.Fatal("provisioned user must never be admin")
	}
	if u.SSOSubject == nil || *u.SSOSubject != "kc-new" {
		t.Fatal("subject was not bound")
	}
	if u.PasswordHash == "" || strings.Contains(u.PasswordHash, "kc-new") {
		t.Fatal("password hash must be a random bcrypt hash")
	}
}

func TestAutoProvisionSecondLoginReusesTheUser(t *testing.T) {
	e := newProvisionEnv(t, true, newClaims, []string{DefaultSSORole})
	e.login(t)
	if _, outcome := e.login(t); outcome != SSOOutcomeOK {
		t.Fatalf("second outcome = %q", outcome)
	}
	if e.repo.created != 1 {
		t.Fatalf("created = %d, want 1", e.repo.created)
	}
}

func TestAutoProvisionStillNeedsTheRole(t *testing.T) {
	e := newProvisionEnv(t, true, newClaims, []string{"other"})
	if _, outcome := e.login(t); outcome != SSOOutcomeNotAuthorized {
		t.Fatalf("outcome = %q", outcome)
	}
	if e.repo.created != 0 {
		t.Fatal("a user was created without the role")
	}
}

func TestAutoProvisionNeedsAnEmployeeClaim(t *testing.T) {
	e := newProvisionEnv(t, true, map[string]any{"name": "No Number"}, []string{DefaultSSORole})
	if _, outcome := e.login(t); outcome != SSOOutcomeNotRegistered {
		t.Fatalf("outcome = %q", outcome)
	}
	if e.repo.created != 0 {
		t.Fatal("a user was created without an employee number")
	}
}

func TestAutoProvisionNeverReusesAnInactiveEmployeeNumber(t *testing.T) {
	e := newProvisionEnv(t, true, newClaims, []string{DefaultSSORole})
	e.repo.inactive = []*domain.User{{ID: "uuid-old", EmployeeID: "020001", IsActive: false}}
	if _, outcome := e.login(t); outcome != SSOOutcomeConflict {
		t.Fatalf("outcome = %q", outcome)
	}
	if e.repo.created != 0 {
		t.Fatal("an inactive account's employee number was reused")
	}
}

func TestDisplayNameFallsBackAndIsCapped(t *testing.T) {
	if got := displayNameFromClaims(map[string]any{"name": 5}, "020001"); got != "020001" {
		t.Fatalf("got %q", got)
	}
	long := strings.Repeat("ก", 300)
	if got := displayNameFromClaims(map[string]any{"name": long}, "x"); len([]rune(got)) != 100 {
		t.Fatalf("len = %d", len([]rune(got)))
	}
}
