package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// The display must survive a backend outage on the last good layouts.
func TestEdgeDashboardCacheKeepsLastGoodLayoutOnError(t *testing.T) {
	var fail atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer edge-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if fail.Load() {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_, _ = w.Write([]byte(`{"data":[{"id":"d1","name":"Line 1","definition":{"schema_version":1,"widgets":[]},"updated_at":"2026-09-29T00:00:00Z"}]}`))
	}))
	defer server.Close()
	previous := gConfig.Load()
	t.Cleanup(func() { gConfig.Store(previous) })
	gConfig.Store(&Config{FileConfig: FileConfig{ServerURL: server.URL}, APIToken: "edge-token"})

	cache := &edgeDashboardCache{path: filepath.Join(t.TempDir(), "dashboards.json")}
	client := NewClient(server.URL)
	cache.refresh(client)
	if len(cache.dashboards) != 1 || cache.dashboards[0].Name != "Line 1" || cache.lastError != "" {
		t.Fatalf("first sync: %+v err=%q", cache.dashboards, cache.lastError)
	}
	fail.Store(true)
	cache.refresh(client)
	if len(cache.dashboards) != 1 || cache.lastError == "" {
		t.Fatalf("an outage must keep the last layout and report it: %+v err=%q", cache.dashboards, cache.lastError)
	}
}

func TestDisplayAnalyticsCollapsesToTheLocalWindow(t *testing.T) {
	now := time.Now().UTC()
	store := newTestLocalStore(t, &now)
	store.Record(testEnvelope("a", now.Add(-10*time.Minute), `{"text":"5F1"}`))
	store.Record(testEnvelope("b", now.Add(-2*time.Hour), `{"text":"Q7"}`))
	saved := gLocalEvents
	gLocalEvents = store
	defer func() { gLocalEvents = saved }()

	post := func(body string) (int, []localPoint) {
		rec := httptest.NewRecorder()
		handleDisplayAnalytics(rec, httptest.NewRequest(http.MethodPost, "/api/display/analytics", strings.NewReader(body)))
		var out struct {
			Points []localPoint `json:"points"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out.Points
	}
	// A 30-day dashboard range and a day bucket are what the frontend offers;
	// on the Edge they must still answer from the 3 h window.
	if code, pts := post(`{"measure":"count","time_range":"30d","time_bucket":"day"}`); code != 200 || len(pts) != 2 {
		t.Fatalf("30d/day on the Edge = %d %+v, want 200 with 2 hour buckets", code, pts)
	}
	if code, pts := post(`{"measure":"count","time_range":"1h"}`); code != 200 || len(pts) != 1 || pts[0].Value != 1 {
		t.Fatalf("1h KPI = %d %+v, want 1", code, pts)
	}
	if code, _ := post(`{`); code != http.StatusBadRequest {
		t.Fatalf("bad JSON = %d, want 400", code)
	}
}

func TestDisplayDashboardsIsAnEmptyListBeforeFirstSync(t *testing.T) {
	saved := gEdgeDashboards
	gEdgeDashboards = &edgeDashboardCache{}
	defer func() { gEdgeDashboards = saved }()
	rec := httptest.NewRecorder()
	handleDisplayDashboards(rec, httptest.NewRequest(http.MethodGet, "/api/display/dashboards", nil))
	if !strings.Contains(rec.Body.String(), `"dashboards":[]`) {
		t.Fatalf("expected an empty list, got %s", rec.Body.String())
	}
}
