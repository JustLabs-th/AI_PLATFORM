package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestReplaceMDNSCandidateUsesClientAddress(t *testing.T) {
	mdns := "candidate:1 1 udp 2113937151 3f2a1c4e-1111-2222-3333-444455556666.local 61330 typ host generation 0"
	got := replaceMDNSCandidate(mdns, "192.168.89.222")
	if !strings.Contains(got, " 192.168.89.222 61330 typ host") || strings.Contains(got, ".local") {
		t.Fatalf("mDNS host not replaced: %q", got)
	}
	for _, unchanged := range []string{
		"candidate:1 1 udp 2113937151 192.168.89.222 61330 typ host",         // already an address
		"candidate:2 1 udp 1677729535 1.2.3.4 50000 typ srflx raddr 0.0.0.0", // not a host candidate
		"",
	} {
		if got := replaceMDNSCandidate(unchanged, "10.0.0.1"); got != unchanged {
			t.Fatalf("candidate %q must pass through, got %q", unchanged, got)
		}
	}
	for _, client := range []string{"not-an-ip", "127.0.0.1", "::1"} {
		if got := replaceMDNSCandidate(mdns, client); got != mdns {
			t.Fatalf("client %q is unusable (loopback = tunnelled page); candidate must pass through, got %q", client, got)
		}
	}
}

func TestLocalLiveRegistryLimitsConcurrentViews(t *testing.T) {
	r := &localLiveRegistry{sessions: map[string]*localLiveSession{}}
	for i := 0; i < maxLocalLiveSessions; i++ {
		if err := r.add(&localLiveSession{id: string(rune('a' + i))}); err != nil {
			t.Fatalf("view %d rejected: %v", i, err)
		}
	}
	if err := r.add(&localLiveSession{id: "over"}); err == nil {
		t.Fatal("a view beyond the limit must be rejected")
	}
	r.remove("a")
	if err := r.add(&localLiveSession{id: "again"}); err != nil {
		t.Fatalf("a freed slot must be reusable: %v", err)
	}
}

// The operator asked for ten simultaneous local views; this pins that number, not just "the constant".
func TestLocalLiveRegistryAllowsExactlyTenViews(t *testing.T) {
	r := &localLiveRegistry{sessions: map[string]*localLiveSession{}}
	for i := 1; i <= 10; i++ {
		if err := r.add(&localLiveSession{id: fmt.Sprintf("v%d", i)}); err != nil {
			t.Fatalf("view %d of 10 rejected: %v", i, err)
		}
	}
	err := r.add(&localLiveSession{id: "v11"})
	if err == nil || !strings.Contains(err.Error(), "at most 10") {
		t.Fatalf("the 11th view must be rejected with the limit named, got %v", err)
	}
}

func TestLocalLiveStreamReportsStartupFailureAsEvent(t *testing.T) {
	saved := gIngestManager
	gIngestManager = nil
	defer func() { gIngestManager = saved }()

	rec := httptest.NewRecorder()
	handleLocalLiveStream(rec, httptest.NewRequest(http.MethodGet, "/api/live/stream?camera=cam01", nil))
	if ct := rec.Header().Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("start-up failures must still be an event stream (EventSource cannot read error bodies), got %q", ct)
	}
	if body := rec.Body.String(); !strings.Contains(body, "event: failure") || !strings.Contains(body, "SINGLE_INGEST_V2") {
		t.Fatalf("expected a failure event naming the cause, got %q", body)
	}
}

func TestLocalLiveSignalRejectsUnknownSession(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/api/live/sessions/nope/signals", strings.NewReader(`{"kind":"ice"}`))
	req.SetPathValue("id", "nope")
	rec := httptest.NewRecorder()
	handleLocalLiveSignal(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("signals for a session this Edge is not running must be refused, got %d", rec.Code)
	}
}

// The live monitor is public (no login); every configuration route must stay
// behind auth, including attempts to reach one through the public prefix.
func TestWebAuthExemptsOnlyTheLiveMonitor(t *testing.T) {
	previous := gConfig.Load()
	t.Cleanup(func() { gConfig.Store(previous) })
	gConfig.Store(&Config{WebUsername: "admin", WebPassword: "correct-horse-battery"})

	mux := http.NewServeMux()
	ok := func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }
	for _, route := range []string{"GET /live", "GET /api/live/cameras", "GET /display", "GET /api/display/dashboards",
		"GET /api/config", "POST /api/config",
		"POST /api/token", "POST /api/register", "GET /api/status", "GET /"} {
		mux.HandleFunc(route, ok)
	}
	handler := requireWebAuth(mux)
	serve := func(method, path string) int {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
		return rec.Code
	}

	for _, path := range []string{"/live", "/api/live/cameras", "/display", "/api/display/dashboards"} {
		if code := serve(http.MethodGet, path); code != http.StatusOK {
			t.Errorf("GET %s without login = %d, want 200", path, code)
		}
	}
	for _, c := range []struct{ method, path string }{
		{http.MethodGet, "/"}, {http.MethodGet, "/api/config"}, {http.MethodPost, "/api/config"},
		{http.MethodPost, "/api/token"}, {http.MethodPost, "/api/register"}, {http.MethodGet, "/api/status"},
	} {
		if code := serve(c.method, c.path); code != http.StatusUnauthorized {
			t.Errorf("%s %s without login = %d, want 401", c.method, c.path, code)
		}
	}
	// Traversal through the public prefix must not reach a protected handler.
	for _, path := range []string{"/api/live/../config", "/api/live/%2e%2e/config", "/api/display/%2e%2e/config"} {
		if code := serve(http.MethodGet, path); code == http.StatusOK {
			t.Errorf("GET %s without login reached a handler (200)", path)
		}
	}
}
