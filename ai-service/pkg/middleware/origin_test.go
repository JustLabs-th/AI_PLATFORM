package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestOriginPolicyHTTPAndWebSocketChecksUseSameAllowlist(t *testing.T) {
	policy, err := NewOriginPolicy("https://ai.dxfa.srt,http://localhost:3000")
	if err != nil {
		t.Fatal(err)
	}
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	handler := policy.Handler(next)

	allowed := httptest.NewRequest(http.MethodOptions, "/v1/projects", nil)
	allowed.Header.Set("Origin", "https://ai.dxfa.srt")
	allowedRecorder := httptest.NewRecorder()
	handler.ServeHTTP(allowedRecorder, allowed)
	if allowedRecorder.Code != http.StatusNoContent || allowedRecorder.Header().Get("Access-Control-Allow-Origin") != "https://ai.dxfa.srt" {
		t.Fatalf("allowed origin got status %d and header %q", allowedRecorder.Code, allowedRecorder.Header().Get("Access-Control-Allow-Origin"))
	}
	if !policy.AllowsRequest(allowed) {
		t.Fatal("WebSocket check rejected an HTTP-allowed origin")
	}

	denied := httptest.NewRequest(http.MethodGet, "/v1/projects", nil)
	denied.Header.Set("Origin", "https://attacker.example")
	deniedRecorder := httptest.NewRecorder()
	handler.ServeHTTP(deniedRecorder, denied)
	if deniedRecorder.Code != http.StatusForbidden || policy.AllowsRequest(denied) {
		t.Fatalf("disallowed origin got HTTP status %d, websocket allowed=%v", deniedRecorder.Code, policy.AllowsRequest(denied))
	}
}

func TestOriginPolicyAllowsServiceRequestsWithoutOrigin(t *testing.T) {
	policy, err := NewOriginPolicy("https://ai.dxfa.srt")
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	if !policy.AllowsRequest(req) {
		t.Fatal("request without browser Origin should be allowed")
	}
}

func TestOriginPolicyRejectsMalformedConfiguration(t *testing.T) {
	for _, raw := range []string{"", "*", "https://ai.dxfa.srt/path", "ftp://ai.dxfa.srt"} {
		if _, err := NewOriginPolicy(raw); err == nil {
			t.Fatalf("expected %q to be rejected", raw)
		}
	}
}
