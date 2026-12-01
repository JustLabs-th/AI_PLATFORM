package auth

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"testing"
	"time"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"ai-service/pkg/jwt"
)

const returnTo = "https://tianyan.ai/login"

// fakeAuthRepo implements only what SSO touches; any other call panics through the nil interface.
type fakeAuthRepo struct {
	repository.AuthRepository
	users       []*domain.User
	inactive    []*domain.User // exist in the table but are never returned as active
	created     int
	userLookups int
	refreshSave int
	failures    int
}

func (r *fakeAuthRepo) GetUserBySSOSubject(_ context.Context, sub string) (*domain.User, error) {
	r.userLookups++
	for _, u := range r.users {
		if u.SSOSubject != nil && *u.SSOSubject == sub {
			return u, nil
		}
	}
	return nil, nil
}

func (r *fakeAuthRepo) GetUserByEmployeeID(_ context.Context, id string) (*domain.User, error) {
	r.userLookups++
	for _, u := range r.users {
		if u.EmployeeID == id && u.IsActive {
			return u, nil
		}
	}
	return nil, nil
}

func (r *fakeAuthRepo) BindSSOSubject(_ context.Context, userID, sub string) (bool, error) {
	for _, u := range r.users {
		if u.SSOSubject != nil && *u.SSOSubject == sub {
			return false, errors.New(`pq: duplicate key value violates unique constraint "idx_users_sso_subject"`)
		}
	}
	for _, u := range r.users {
		if u.ID == userID && u.SSOSubject == nil {
			u.SSOSubject = &sub
			return true, nil
		}
	}
	return false, nil
}

func (r *fakeAuthRepo) SaveRefreshToken(context.Context, string, string, int) error {
	r.refreshSave++
	return nil
}

type fakeIdP struct {
	identity *domain.SSOIdentity
	err      error
	verifier string
	nonce    string
}

func (f *fakeIdP) AuthURL(_ context.Context, state, nonce, verifier string) (string, error) {
	f.nonce, f.verifier = nonce, verifier
	return "https://idp.example/auth?state=" + url.QueryEscape(state), nil
}

func (f *fakeIdP) Complete(_ context.Context, _, verifier, nonce string) (*domain.SSOIdentity, error) {
	if f.err != nil {
		return nil, f.err
	}
	if verifier != f.verifier || nonce != f.nonce {
		return nil, errors.New("verifier or nonce not passed through")
	}
	return f.identity, nil
}

func ident(sub string, roles []string, claims map[string]any) *domain.SSOIdentity {
	return &domain.SSOIdentity{Subject: sub, Roles: roles, Claims: claims}
}

type ssoEnv struct {
	sso  *SSO
	repo *fakeAuthRepo
	idp  *fakeIdP
	jwt  *jwt.Manager
}

func newSSOEnv(t *testing.T, users ...*domain.User) *ssoEnv {
	t.Helper()
	repo := &fakeAuthRepo{users: users}
	manager := jwt.NewManager(strings.Repeat("test-only-jwt-secret-", 3))
	idp := &fakeIdP{identity: ident("kc-1", []string{DefaultSSORole}, map[string]any{"employeeNumber": "015298"})}
	sso, err := NewSSO(New(repo, nil, manager), validSSO(), idp)
	if err != nil {
		t.Fatal(err)
	}
	return &ssoEnv{sso: sso, repo: repo, idp: idp, jwt: manager}
}

func person(id string, admin bool) *domain.User {
	return &domain.User{ID: "uuid-" + id, EmployeeID: id, Name: "Person " + id, IsActive: true, IsAdmin: admin}
}

// login drives Start + Callback with a matching browser cookie and returns the callback result.
func (e *ssoEnv) login(t *testing.T) (redirect, outcome string) {
	t.Helper()
	_, state, err := e.sso.Start(context.Background(), returnTo)
	if err != nil {
		t.Fatal(err)
	}
	redirect, outcome, err = e.sso.Callback(context.Background(), state, state, "code", "")
	if err != nil {
		t.Fatal(err)
	}
	return redirect, outcome
}

func fragment(t *testing.T, redirect string) url.Values {
	t.Helper()
	u, err := url.Parse(redirect)
	if err != nil {
		t.Fatal(err)
	}
	if got := u.Scheme + "://" + u.Host + u.Path; got != returnTo {
		t.Fatalf("redirected to %s, want %s", got, returnTo)
	}
	v, _ := url.ParseQuery(u.Fragment)
	return v
}

func TestSSOHappyPathBindsSubjectAndIssuesPlatformTokens(t *testing.T) {
	e := newSSOEnv(t, person("015298", false))
	redirect, outcome := e.login(t)
	if outcome != SSOOutcomeOK {
		t.Fatalf("outcome %s", outcome)
	}
	ticket := fragment(t, redirect).Get("sso_ticket")
	if ticket == "" {
		t.Fatalf("no ticket in %s", redirect)
	}
	token, err := e.sso.Exchange(ticket)
	if err != nil || token.AccessToken == "" || token.RefreshToken == "" {
		t.Fatalf("exchange: %v %+v", err, token)
	}
	claims, err := e.jwt.ValidateAccessToken(token.AccessToken)
	if err != nil || claims.UserID != "uuid-015298" || claims.EmployeeID != "015298" {
		t.Fatalf("claims %+v err %v", claims, err)
	}
	if got := e.repo.users[0].SSOSubject; got == nil || *got != "kc-1" {
		t.Fatalf("subject not bound: %v", got)
	}
	if e.repo.refreshSave != 1 {
		t.Fatalf("refresh token saved %d times", e.repo.refreshSave)
	}
	if _, err := e.sso.Exchange(ticket); !errors.Is(err, ErrSSOBadTicket) {
		t.Fatalf("ticket reused: %v", err)
	}
}

func TestSSOTicketExpires(t *testing.T) {
	e := newSSOEnv(t, person("015298", false))
	redirect, _ := e.login(t)
	ticket := fragment(t, redirect).Get("sso_ticket")
	e.sso.tickets.now = func() time.Time { return time.Now().Add(ssoTicketTTL + time.Second) }
	if _, err := e.sso.Exchange(ticket); !errors.Is(err, ErrSSOBadTicket) {
		t.Fatalf("expired ticket accepted: %v", err)
	}
}

func TestSSOReturnToMustBeAnAllowedOrigin(t *testing.T) {
	e := newSSOEnv(t)
	for _, bad := range []string{
		"", "/login", "//evil.example/x", "https://evil.example/", "http://tianyan.ai/login",
		"https://tianyan.ai.evil.example/", "https://tianyan.ai@evil.example/", "https://evil.example\\@tianyan.ai/",
		"https://tianyan.ai/login#frag", "javascript:alert(1)", "https://tianyan.ai:8443/",
	} {
		if _, _, err := e.sso.Start(context.Background(), bad); !errors.Is(err, ErrSSOBadReturn) {
			t.Errorf("returnTo %q accepted (err=%v)", bad, err)
		}
	}
	if _, _, err := e.sso.Start(context.Background(), "https://tianyan.ai/projects?x=1"); err != nil {
		t.Fatalf("allowed origin refused: %v", err)
	}
}

func TestSSOStateIsBoundToTheBrowserAndSingleUse(t *testing.T) {
	e := newSSOEnv(t, person("015298", false))
	_, state, _ := e.sso.Start(context.Background(), returnTo)
	for name, cookie := range map[string]string{"no cookie": "", "another browser's cookie": "x" + state} {
		if _, _, err := e.sso.Callback(context.Background(), state, cookie, "code", ""); !errors.Is(err, ErrSSOBadState) {
			t.Fatalf("%s accepted: %v", name, err)
		}
	}
	if _, outcome, err := e.sso.Callback(context.Background(), state, state, "code", ""); err != nil || outcome != SSOOutcomeOK {
		t.Fatalf("legitimate callback after failed attempts: %s %v", outcome, err)
	}
	if _, _, err := e.sso.Callback(context.Background(), state, state, "code", ""); !errors.Is(err, ErrSSOBadState) {
		t.Fatalf("replayed callback accepted: %v", err)
	}
	if _, _, err := e.sso.Callback(context.Background(), "never-issued", "never-issued", "code", ""); !errors.Is(err, ErrSSOBadState) {
		t.Fatalf("unknown state accepted: %v", err)
	}
	// An expired state is as good as unknown.
	_, state, _ = e.sso.Start(context.Background(), returnTo)
	e.sso.states.now = func() time.Time { return time.Now().Add(ssoStateTTL + time.Second) }
	if _, _, err := e.sso.Callback(context.Background(), state, state, "code", ""); !errors.Is(err, ErrSSOBadState) {
		t.Fatalf("expired state accepted: %v", err)
	}
}

func TestSSOWithoutTheRoleLearnsNothingAndGetsNoTokens(t *testing.T) {
	e := newSSOEnv(t, person("015298", false))
	for name, roles := range map[string][]string{"no roles": nil, "other roles": {"developer", "default-roles-srt"}, "near miss": {"Tianyan", "tianyan "}} {
		e.idp.identity.Roles = roles
		redirect, outcome := e.login(t)
		if outcome != SSOOutcomeNotAuthorized || fragment(t, redirect).Get("sso_ticket") != "" {
			t.Fatalf("%s: outcome %s redirect %s", name, outcome, redirect)
		}
	}
	if e.repo.userLookups != 0 || e.repo.refreshSave != 0 || e.repo.users[0].SSOSubject != nil {
		t.Fatalf("role-less login touched accounts: lookups=%d refresh=%d bound=%v", e.repo.userLookups, e.repo.refreshSave, e.repo.users[0].SSOSubject)
	}
}

func TestSSORefusesUnknownInactiveAndConflictingIdentities(t *testing.T) {
	inactive := person("015298", false)
	inactive.IsActive = false
	boundElsewhere := person("015299", false)
	other := "another-subject"
	boundElsewhere.SSOSubject = &other
	e := newSSOEnv(t, inactive, boundElsewhere)

	cases := []struct {
		name    string
		sub     string
		claims  map[string]any
		outcome string
	}{
		{"unknown employee number (never auto-created)", "kc-1", map[string]any{"employeeNumber": "999999"}, SSOOutcomeNotRegistered},
		{"inactive user", "kc-2", map[string]any{"employeeNumber": "015298"}, SSOOutcomeNotRegistered},
		{"no usable claim", "kc-3", map[string]any{"employeeNumber": 15299}, SSOOutcomeNotRegistered},
		{"account already bound to another subject", "kc-4", map[string]any{"employeeNumber": "015299"}, SSOOutcomeConflict},
	}
	for _, tc := range cases {
		e.idp.identity = ident(tc.sub, []string{DefaultSSORole}, tc.claims)
		redirect, outcome := e.login(t)
		if outcome != tc.outcome || fragment(t, redirect).Get("sso_ticket") != "" || fragment(t, redirect).Get("sso_error") != tc.outcome {
			t.Errorf("%s: outcome %s redirect %s", tc.name, outcome, redirect)
		}
	}
	if len(e.repo.users) != 2 || e.repo.refreshSave != 0 || *boundElsewhere.SSOSubject != other {
		t.Fatal("a refused login changed accounts or issued tokens")
	}
}

func TestSSOBoundSubjectWinsOverTheEmployeeClaim(t *testing.T) {
	a, b := person("015298", false), person("015299", false)
	sub := "kc-a"
	a.SSOSubject = &sub
	e := newSSOEnv(t, a, b)
	// kc-a now claims to be employee 015299: it still signs in as A, never as B.
	e.idp.identity = ident("kc-a", []string{DefaultSSORole}, map[string]any{"employeeNumber": "015299"})
	redirect, outcome := e.login(t)
	if outcome != SSOOutcomeOK {
		t.Fatalf("outcome %s", outcome)
	}
	token, _ := e.sso.Exchange(fragment(t, redirect).Get("sso_ticket"))
	claims, _ := e.jwt.ValidateAccessToken(token.AccessToken)
	if claims.EmployeeID != "015298" || b.SSOSubject != nil {
		t.Fatalf("signed in as %s, B bound=%v", claims.EmployeeID, b.SSOSubject)
	}
	// A subject that is bound to A cannot be bound to B through the employee claim either.
	a.SSOSubject = nil
	e.repo.users = []*domain.User{a, b}
	b.SSOSubject = &sub
	e.idp.identity = ident("kc-other", []string{DefaultSSORole}, map[string]any{"employeeNumber": "015298"})
	if _, outcome := e.login(t); outcome != SSOOutcomeOK {
		t.Fatalf("A should bind its own new subject: %s", outcome)
	}
}

func TestSSONeverGrantsAdminFromTheIdentityProvider(t *testing.T) {
	e := newSSOEnv(t, person("015298", false))
	e.idp.identity.Claims = map[string]any{
		"employeeNumber": "015298", "is_admin": true, "is_system_admin": true, "admin": true,
		"groups": []any{"org-admins", "/org-owners"},
	}
	e.idp.identity.Roles = []string{DefaultSSORole, "admin", "org-admins"}
	redirect, _ := e.login(t)
	token, err := e.sso.Exchange(fragment(t, redirect).Get("sso_ticket"))
	if err != nil {
		t.Fatal(err)
	}
	if claims, _ := e.jwt.ValidateAccessToken(token.AccessToken); claims.IsAdmin {
		t.Fatal("IdP claims produced an admin session")
	}
	// And a genuine local admin stays one.
	e = newSSOEnv(t, person("015298", true))
	redirect, _ = e.login(t)
	token, _ = e.sso.Exchange(fragment(t, redirect).Get("sso_ticket"))
	if claims, _ := e.jwt.ValidateAccessToken(token.AccessToken); !claims.IsAdmin {
		t.Fatal("local admin flag was lost")
	}
}

func TestSSOIdPFailuresAreCodedAndLeakNothing(t *testing.T) {
	e := newSSOEnv(t, person("015298", false))
	e.idp.err = errors.New("id token rejected: signature invalid")
	redirect, outcome := e.login(t)
	if outcome != SSOOutcomeFailed || strings.Contains(redirect, "signature") || fragment(t, redirect).Get("sso_error") != "failed" {
		t.Fatalf("outcome %s redirect %s", outcome, redirect)
	}
	// The person pressing Cancel at Keycloak returns with ?error=.
	e.idp.err = nil
	_, state, _ := e.sso.Start(context.Background(), returnTo)
	redirect, outcome, err := e.sso.Callback(context.Background(), state, state, "", "access_denied")
	if err != nil || outcome != SSOOutcomeDenied || fragment(t, redirect).Get("sso_error") != "denied" {
		t.Fatalf("cancel: %s %v", outcome, err)
	}
}

func TestEmployeeIDFromClaims(t *testing.T) {
	order := DefaultSSOUserClaims
	cases := []struct {
		name   string
		claims map[string]any
		want   string
	}{
		{"first claim wins", map[string]any{"employee_id": "000001", "employeeNumber": "000002"}, "000001"},
		{"falls through to the next", map[string]any{"employeeNumber": "015298"}, "015298"},
		{"literal dotted claim", map[string]any{"srt.adUsername": "015298"}, "015298"},
		{"nested dotted claim", map[string]any{"srt": map[string]any{"adUsername": "015298"}}, "015298"},
		{"preferred_username last", map[string]any{"preferred_username": " 015298 "}, "015298"},
		{"leading zeros kept (string)", map[string]any{"employeeNumber": "000012"}, "000012"},
		{"number refused", map[string]any{"employeeNumber": 15298.0}, ""},
		{"empty skipped", map[string]any{"employee_id": " ", "employeeNumber": "015298"}, "015298"},
		{"too long refused", map[string]any{"employeeNumber": strings.Repeat("9", 65)}, ""},
		{"none", map[string]any{"email": "a@b"}, ""},
	}
	for _, tc := range cases {
		if got := employeeIDFromClaims(tc.claims, order); got != tc.want {
			t.Errorf("%s: got %q want %q", tc.name, got, tc.want)
		}
	}
}

func TestSSOPendingStoreIsBounded(t *testing.T) {
	e := newSSOEnv(t)
	e.sso.states.max = 3
	for i := 0; i < 3; i++ {
		if _, _, err := e.sso.Start(context.Background(), returnTo); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := e.sso.Start(context.Background(), returnTo); !errors.Is(err, ErrSSOBusy) {
		t.Fatalf("store grew past its bound: %v", err)
	}
}

func TestNewSSORequiresEnabledValidConfig(t *testing.T) {
	if _, err := NewSSO(nil, SSOConfig{}, &fakeIdP{}); err == nil {
		t.Fatal("disabled config accepted")
	}
	bad := validSSO()
	bad.RequiredRole = ""
	if _, err := NewSSO(nil, bad, &fakeIdP{}); err == nil {
		t.Fatal("config without a role gate accepted")
	}
}

func (r *fakeAuthRepo) RecordLoginFailure(context.Context, string) error { r.failures++; return nil }
func (r *fakeAuthRepo) ResetLoginFailures(context.Context, string) error { return nil }
