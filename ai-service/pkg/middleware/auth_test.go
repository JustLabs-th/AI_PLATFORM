package middleware

import (
	"ai-service/internal/domain"
	"ai-service/pkg/jwt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"
)

// Regression: /v1/pip/simple/ (the internal PEP 503 package index edge-agent's
// pip points --index-url at) must bypass JWT entirely — pip itself makes the
// request and has no mechanism to attach a bearer token. Without this
// exemption every request 401'd with "missing authorization" before ever
// reaching the handler, found live the first time an admin-uploaded package
// was fetched through the real endpoint.
func TestAuth_ExemptsPipSimpleIndexFromJWT(t *testing.T) {
	mgr := jwt.NewManager("test-secret")
	called := false
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusOK)
	})
	handler := Auth(mgr, nil)(next)

	req := httptest.NewRequest(http.MethodGet, "/v1/pip/simple/somepkg/", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if !called {
		t.Fatalf("expected the handler to run without a token, got status %d", rec.Code)
	}
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
}

func TestAuth_StillRejectsUnauthenticatedAdminRoutes(t *testing.T) {
	mgr := jwt.NewManager("test-secret")
	called := false
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
	})
	handler := Auth(mgr, nil)(next)

	req := httptest.NewRequest(http.MethodPost, "/v1/admin/python-packages/somepkg/files", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if called {
		t.Fatal("expected the admin upload route to still require a token")
	}
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", rec.Code)
	}
}

func TestAuth_RejectsAccessTokenInQueryString(t *testing.T) {
	mgr := jwt.NewManager("test-secret")
	token, err := mgr.GenerateAccessToken(domain.TokenClaims{UserID: "user-1"})
	if err != nil {
		t.Fatal(err)
	}
	handler := Auth(mgr, NewStreamTicketManager(30*time.Second))(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("query-string access token must not reach the handler")
	}))
	req := httptest.NewRequest(http.MethodGet, "/v1/jobs/job-1/stream?token="+url.QueryEscape(token), nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("got status %d, want 401", rec.Code)
	}
}

func TestAuth_RejectsAccessTokenCookie(t *testing.T) {
	mgr := jwt.NewManager("test-secret")
	token, err := mgr.GenerateAccessToken(domain.TokenClaims{UserID: "user-1"})
	if err != nil {
		t.Fatal(err)
	}
	handler := Auth(mgr, nil)(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("cookie access token must not reach the handler")
	}))
	req := httptest.NewRequest(http.MethodGet, "/v1/projects", nil)
	req.AddCookie(&http.Cookie{Name: "auth_token", Value: token})
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("got status %d, want 401", rec.Code)
	}
}
