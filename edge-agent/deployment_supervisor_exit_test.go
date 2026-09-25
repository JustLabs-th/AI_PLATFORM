package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestReportIntentionalStopSkipsStatusWhileAgentExits(t *testing.T) {
	var stoppedPosts atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/status") {
			stoppedPosts.Add(1)
		}
		_, _ = w.Write([]byte(`{"data":{}}`))
	}))
	defer server.Close()
	client := NewClient(server.URL)
	cfg := &Config{APIToken: "test-token"}

	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{}}
	s.reportIntentionalStop(client, cfg, "dep-1")
	if got := stoppedPosts.Load(); got != 1 {
		t.Fatalf("a backend-requested stop must report stopped once, got %d posts", got)
	}

	s.shutdown()
	s.reportIntentionalStop(client, cfg, "dep-1")
	if got := stoppedPosts.Load(); got != 1 {
		t.Fatalf("an exiting agent must leave the status alone, got %d posts", got)
	}
}
