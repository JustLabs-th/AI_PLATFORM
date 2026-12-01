package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"log"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"

	"ai-service/internal/domain"
)

// Outcomes reported to the browser (as #sso_error=<code>) and to the log. Fixed strings only: they
// never carry token contents, claim values or user details.
const (
	SSOOutcomeOK            = "ok"
	SSOOutcomeDenied        = "denied"         // the person cancelled or the IdP refused
	SSOOutcomeFailed        = "failed"         // exchange or token verification failed
	SSOOutcomeNotAuthorized = "not_authorized" // verified, but without the required role
	SSOOutcomeNotRegistered = "not_registered" // no active platform user for this identity
	SSOOutcomeConflict      = "conflict"       // identity already belongs to another account
	SSOOutcomeInactive      = "inactive"

	ssoStateTTL   = 5 * time.Minute
	ssoTicketTTL  = 60 * time.Second
	ssoMaxPending = 5000
)

var (
	ErrSSOBadReturn = errors.New("return_to is not an allowed frontend location")
	ErrSSOBadState  = errors.New("unknown, expired or already used state")
	ErrSSOBadTicket = errors.New("unknown, expired or already used ticket")
	ErrSSOBusy      = errors.New("too many pending SSO logins")

	errSSONotRegistered = errors.New("no active user for this identity")
	errSSOConflict      = errors.New("identity is bound to another account")
	errSSOInactive      = errors.New("account is inactive")
)

// SSOIdentityProvider is the OIDC relying party (implemented by pkg/oidcclient).
type SSOIdentityProvider interface {
	AuthURL(ctx context.Context, state, nonce, verifier string) (string, error)
	Complete(ctx context.Context, code, verifier, nonce string) (*domain.SSOIdentity, error)
}

type ssoPending struct {
	nonce, verifier, returnTo string
}

// SSO runs the Keycloak login (ADR 011). It issues the same platform tokens as a password login.
type SSO struct {
	uc      *UseCase
	cfg     SSOConfig
	idp     SSOIdentityProvider
	states  *singleUseStore[ssoPending]
	tickets *singleUseStore[*domain.AuthToken]
}

func NewSSO(uc *UseCase, cfg SSOConfig, idp SSOIdentityProvider) (*SSO, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	if !cfg.Enabled || idp == nil {
		return nil, errors.New("SSO is not enabled")
	}
	return &SSO{
		uc: uc, cfg: cfg, idp: idp,
		states:  newSingleUseStore[ssoPending](ssoStateTTL, ssoMaxPending, time.Now),
		tickets: newSingleUseStore[*domain.AuthToken](ssoTicketTTL, ssoMaxPending, time.Now),
	}, nil
}

// Start begins a login. returnTo is where the browser lands afterwards; its origin must be one of the
// configured frontend origins. It returns the IdP URL and the state, which the handler also binds to
// the browser with a cookie so a callback cannot be replayed into someone else's browser.
func (s *SSO) Start(ctx context.Context, returnTo string) (authURL, state string, err error) {
	target, err := s.checkReturnTo(returnTo)
	if err != nil {
		return "", "", err
	}
	nonce, err := randomToken()
	if err != nil {
		return "", "", err
	}
	verifier, err := randomToken()
	if err != nil {
		return "", "", err
	}
	state, err = s.states.put(ssoPending{nonce: nonce, verifier: verifier, returnTo: target})
	if err != nil {
		return "", "", err
	}
	authURL, err = s.idp.AuthURL(ctx, state, nonce, verifier)
	if err != nil {
		s.states.take(state)
		return "", "", err
	}
	return authURL, state, nil
}

// Callback finishes a login. browserState is the cookie value set at Start; it must equal the state
// the IdP sent back. The returned URL is where to redirect the browser (success or a coded failure);
// an error means the request cannot be trusted enough to redirect anywhere.
func (s *SSO) Callback(ctx context.Context, state, browserState, code, idpError string) (redirect, outcome string, err error) {
	if state == "" || subtle.ConstantTimeCompare([]byte(state), []byte(browserState)) != 1 {
		return "", "", ErrSSOBadState
	}
	pending, ok := s.states.take(state)
	if !ok {
		return "", "", ErrSSOBadState
	}
	fail := func(outcome string) (string, string, error) {
		return fragmentURL(pending.returnTo, "sso_error", outcome), outcome, nil
	}
	if idpError != "" || code == "" {
		return fail(SSOOutcomeDenied)
	}
	identity, err := s.idp.Complete(ctx, code, pending.verifier, pending.nonce)
	if err != nil {
		log.Printf("sso: login rejected: %v", err)
		return fail(SSOOutcomeFailed)
	}
	// The role gate comes before any user lookup: someone without it learns nothing about accounts.
	if !hasRole(identity.Roles, s.cfg.RequiredRole) {
		return fail(SSOOutcomeNotAuthorized)
	}
	user, err := s.resolveUser(ctx, identity)
	switch {
	case errors.Is(err, errSSONotRegistered):
		return fail(SSOOutcomeNotRegistered)
	case errors.Is(err, errSSOConflict):
		return fail(SSOOutcomeConflict)
	case errors.Is(err, errSSOInactive):
		return fail(SSOOutcomeInactive)
	case err != nil:
		log.Printf("sso: user resolution failed: %v", err)
		return fail(SSOOutcomeFailed)
	}
	token, err := s.uc.issueTokens(ctx, user)
	if err != nil {
		log.Printf("sso: issuing tokens failed: %v", err)
		return fail(SSOOutcomeFailed)
	}
	ticket, err := s.tickets.put(token)
	if err != nil {
		return fail(SSOOutcomeFailed)
	}
	return fragmentURL(pending.returnTo, "sso_ticket", ticket), SSOOutcomeOK, nil
}

// Exchange trades the one-time ticket for the platform tokens. A ticket works once, for ~60 seconds.
func (s *SSO) Exchange(ticket string) (*domain.AuthToken, error) {
	token, ok := s.tickets.take(ticket)
	if !ok {
		return nil, ErrSSOBadTicket
	}
	return token, nil
}

func (s *SSO) resolveUser(ctx context.Context, id *domain.SSOIdentity) (*domain.User, error) {
	// A bound subject always wins over whatever employee number the token carries today.
	if u, err := s.uc.repo.GetUserBySSOSubject(ctx, id.Subject); err != nil {
		return nil, err
	} else if u != nil {
		if !u.IsActive {
			return nil, errSSOInactive
		}
		return u, nil
	}
	employeeID := employeeIDFromClaims(id.Claims, s.cfg.UserClaims)
	if employeeID == "" {
		return nil, errSSONotRegistered
	}
	u, err := s.uc.repo.GetUserByEmployeeID(ctx, employeeID) // active users only
	if err != nil {
		return nil, err
	}
	if u == nil {
		if !s.cfg.AutoProvision {
			return nil, errSSONotRegistered
		}
		return s.provision(ctx, id, employeeID)
	}
	if u.SSOSubject != nil {
		return nil, errSSOConflict // already bound to a different subject: never rebind
	}
	bound, err := s.uc.repo.BindSSOSubject(ctx, u.ID, id.Subject)
	if err != nil {
		if isUniqueViolation(err) {
			return nil, errSSOConflict
		}
		return nil, err
	}
	if !bound { // lost a race with another login of the same account
		again, err := s.uc.repo.GetUserBySSOSubject(ctx, id.Subject)
		if err != nil {
			return nil, err
		}
		if again == nil || again.ID != u.ID {
			return nil, errSSOConflict
		}
	}
	return u, nil
}

// provision creates the platform user for a verified identity (OIDC_AUTO_PROVISION). The caller has
// already enforced the role gate. The account is never an admin, has no project membership, and gets
// a random password nobody knows, so only SSO can sign in to it until an admin resets the password.
// The Keycloak subject is bound in the same step.
func (s *SSO) provision(ctx context.Context, id *domain.SSOIdentity, employeeID string) (*domain.User, error) {
	secret, err := randomToken()
	if err != nil {
		return nil, err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(secret), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}
	u := &domain.User{
		EmployeeID:   employeeID,
		Name:         displayNameFromClaims(id.Claims, employeeID),
		PasswordHash: string(hash),
	}
	if err := s.uc.repo.CreateUser(ctx, u); err != nil {
		if isUniqueViolation(err) {
			// Same employee number as a deactivated user, or a concurrent first login: never reuse it.
			return nil, errSSOConflict
		}
		return nil, err
	}
	bound, err := s.uc.repo.BindSSOSubject(ctx, u.ID, id.Subject)
	if err != nil {
		if isUniqueViolation(err) {
			return nil, errSSOConflict
		}
		return nil, err
	}
	if !bound {
		return nil, errSSOConflict
	}
	log.Printf("sso: provisioned a new user (non-admin, no projects)")
	return u, nil
}

// displayNameFromClaims picks a human name from the verified claims, falling back to the employee
// number. Only strings are used and the value is capped, so a long claim cannot bloat the row.
func displayNameFromClaims(claims map[string]any, fallback string) string {
	for _, key := range []string{"name", "preferred_username"} {
		if v, ok := claims[key].(string); ok {
			v = strings.TrimSpace(v)
			if v == "" {
				continue
			}
			if r := []rune(v); len(r) > 100 {
				v = string(r[:100])
			}
			return v
		}
	}
	return fallback
}

// checkReturnTo accepts only an absolute URL whose origin is allow-listed, so the ticket can
// never be delivered to another site.
func (s *SSO) checkReturnTo(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" || u.User != nil || u.Fragment != "" || u.RawFragment != "" {
		return "", ErrSSOBadReturn
	}
	origin := u.Scheme + "://" + u.Host
	for _, allowed := range s.cfg.FrontendOrigins {
		if origin == allowed {
			if u.Path == "" {
				u.Path = "/"
			}
			return u.String(), nil
		}
	}
	return "", ErrSSOBadReturn
}

func fragmentURL(base, key, value string) string {
	return base + "#" + url.Values{key: {value}}.Encode()
}

func hasRole(roles []string, want string) bool {
	for _, r := range roles {
		if r == want {
			return true
		}
	}
	return false
}

// employeeIDFromClaims returns the first usable value among the configured claims. Only strings are
// accepted: a JSON number would already have lost the leading zeros of "015298". A dotted name such
// as "srt.adUsername" matches a claim literally named that way, or a nested object.
func employeeIDFromClaims(claims map[string]any, names []string) string {
	for _, name := range names {
		v, ok := claims[name]
		if !ok && strings.Contains(name, ".") {
			v, ok = nested(claims, strings.Split(name, "."))
		}
		if s, isString := v.(string); ok && isString {
			if s = strings.TrimSpace(s); s != "" && len(s) <= 64 {
				return s
			}
		}
	}
	return ""
}

func nested(m map[string]any, path []string) (any, bool) {
	var cur any = m
	for _, part := range path {
		obj, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		if cur, ok = obj[part]; !ok {
			return nil, false
		}
	}
	return cur, true
}

func randomToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// singleUseStore holds short-lived values that can be taken exactly once. It is in memory, so a
// login must finish on the instance that started it (ai-service runs as a single instance).
type singleUseStore[T any] struct {
	mu    sync.Mutex
	items map[string]storeEntry[T]
	ttl   time.Duration
	max   int
	now   func() time.Time
}

type storeEntry[T any] struct {
	value   T
	expires time.Time
}

func newSingleUseStore[T any](ttl time.Duration, max int, now func() time.Time) *singleUseStore[T] {
	return &singleUseStore[T]{items: map[string]storeEntry[T]{}, ttl: ttl, max: max, now: now}
}

func (s *singleUseStore[T]) put(v T) (string, error) {
	key, err := randomToken()
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	if len(s.items) >= s.max {
		for k, e := range s.items {
			if !now.Before(e.expires) {
				delete(s.items, k)
			}
		}
		if len(s.items) >= s.max {
			return "", ErrSSOBusy
		}
	}
	s.items[key] = storeEntry[T]{value: v, expires: now.Add(s.ttl)}
	return key, nil
}

func (s *singleUseStore[T]) take(key string) (T, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.items[key]
	delete(s.items, key)
	var zero T
	if !ok || !s.now().Before(e.expires) {
		return zero, false
	}
	return e.value, true
}
