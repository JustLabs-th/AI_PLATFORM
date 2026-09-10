package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAuthRateLimiterLimitsEmployeeAcrossIPs(t *testing.T) {
	limiter := NewAuthRateLimiter(100, 2, time.Minute)
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	handler := limiter.Handler(next)

	for i, want := range []int{http.StatusNoContent, http.StatusNoContent, http.StatusTooManyRequests} {
		req := httptest.NewRequest(http.MethodPost, "/v1/auth/login", strings.NewReader(`{"employee_id":"EMP001","password":"bad"}`))
		req.RemoteAddr = "192.0.2." + string(rune('1'+i)) + ":1234"
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("request %d: got status %d, want %d", i+1, rec.Code, want)
		}
	}
}

func TestAuthRateLimiterDoesNotAffectNonAuthRoutes(t *testing.T) {
	limiter := NewAuthRateLimiter(1, 1, time.Minute)
	handler := limiter.Handler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))

	for i := 0; i < 2; i++ {
		req := httptest.NewRequest(http.MethodGet, "/v1/projects", nil)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("got status %d on non-auth route", rec.Code)
		}
	}
}
