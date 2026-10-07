package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

// Edge display (GET /display): dashboards designed in the frontend with
// "Show on Edge", rendered here from the local 3 h Event store. The layouts
// are pulled from the backend and cached on disk so the display keeps
// working through a backend/WAN outage. Public like /live (read-only).

//go:embed web/display.html
var localDisplayPage []byte

const edgeDashboardPollInterval = 30 * time.Second

type edgeDisplayDashboard struct {
	ID         string          `json:"id"`
	Name       string          `json:"name"`
	Definition json.RawMessage `json:"definition"`
	UpdatedAt  string          `json:"updated_at"`
}

type edgeDashboardCache struct {
	mu         sync.RWMutex
	path       string
	dashboards []edgeDisplayDashboard
	fetchedAt  time.Time
	lastError  string
}

var gEdgeDashboards = &edgeDashboardCache{}

func (c *Client) GetEdgeDashboards(cfg *Config) ([]edgeDisplayDashboard, error) {
	var resp struct {
		Data []edgeDisplayDashboard `json:"data"`
	}
	if err := c.get("/v1/edge/dashboards", cfg.APIToken, &resp); err != nil {
		return nil, err
	}
	return resp.Data, nil
}

// RunEdgeDashboardSync keeps the cached layouts current.
func RunEdgeDashboardSync(ctx context.Context, client *Client, cacheDir string) {
	gEdgeDashboards.path = filepath.Join(cacheDir, "dashboards.json")
	if data, err := os.ReadFile(gEdgeDashboards.path); err == nil {
		var cached []edgeDisplayDashboard
		if json.Unmarshal(data, &cached) == nil {
			gEdgeDashboards.mu.Lock()
			gEdgeDashboards.dashboards = cached
			gEdgeDashboards.mu.Unlock()
		}
	}
	ticker := time.NewTicker(edgeDashboardPollInterval)
	defer ticker.Stop()
	for {
		gEdgeDashboards.refresh(client)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (d *edgeDashboardCache) refresh(client *Client) {
	cfg := gConfig.Load()
	if cfg == nil || cfg.APIToken == "" || cfg.ServerURL == "" {
		return
	}
	client.SetBase(cfg.ServerURL)
	list, err := client.GetEdgeDashboards(cfg)
	d.mu.Lock()
	defer d.mu.Unlock()
	if err != nil {
		// Keep the last good layouts: the display must survive an outage.
		d.lastError = err.Error()
		return
	}
	d.lastError = ""
	d.fetchedAt = time.Now().UTC()
	if list == nil {
		list = []edgeDisplayDashboard{}
	}
	d.dashboards = list
	if data, err := json.Marshal(list); err == nil && d.path != "" {
		if err := writeFileAtomic(d.path, data, 0o600); err != nil {
			log.Printf("[display] cache layouts: %v", err)
		}
	}
}

func registerLocalDisplayRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /display", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(localDisplayPage)
	})
	mux.HandleFunc("GET /api/display/dashboards", handleDisplayDashboards)
	mux.HandleFunc("POST /api/display/analytics", handleDisplayAnalytics)
	mux.HandleFunc("GET /api/display/events", handleDisplayEvents)
	mux.HandleFunc("GET /api/display/thumbs/{id}", handleDisplayThumb)
}

func handleDisplayDashboards(w http.ResponseWriter, _ *http.Request) {
	gEdgeDashboards.mu.RLock()
	defer gEdgeDashboards.mu.RUnlock()
	dashboards := gEdgeDashboards.dashboards
	if dashboards == nil {
		dashboards = []edgeDisplayDashboard{} // JSON [] rather than null before the first sync
	}
	out := map[string]any{"dashboards": dashboards, "retention_hours": localEventRetention.Hours()}
	if !gEdgeDashboards.fetchedAt.IsZero() {
		out["fetched_at"] = gEdgeDashboards.fetchedAt
	}
	if gEdgeDashboards.lastError != "" {
		out["sync_error"] = gEdgeDashboards.lastError
	}
	writeJSON(w, out)
}

// displayAnalyticsRequest is a dashboard widget plus the dashboard's range.
type displayAnalyticsRequest struct {
	localQuery
	TimeRange string `json:"time_range"`
}

var displayRanges = map[string]time.Duration{"1h": time.Hour, "6h": 6 * time.Hour, "24h": 24 * time.Hour,
	"7d": 7 * 24 * time.Hour, "30d": 30 * 24 * time.Hour}

func handleDisplayAnalytics(w http.ResponseWriter, r *http.Request) {
	if gLocalEvents == nil {
		writeError(w, "local event store is unavailable", http.StatusServiceUnavailable)
		return
	}
	var req displayAnalyticsRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req); err != nil {
		writeError(w, "invalid JSON", http.StatusBadRequest)
		return
	}
	// Ranges longer than the store (and day/week/month buckets) collapse to
	// what the Edge holds; the page says so.
	req.Window = displayRanges[req.TimeRange]
	switch req.TimeBucket {
	case "day", "week", "month":
		req.TimeBucket = "hour"
	}
	points, err := gLocalEvents.Analytics(req.localQuery)
	if err != nil {
		writeError(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	writeJSON(w, map[string]any{"points": points})
}

func handleDisplayEvents(w http.ResponseWriter, r *http.Request) {
	if gLocalEvents == nil {
		writeError(w, "local event store is unavailable", http.StatusServiceUnavailable)
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	writeJSON(w, map[string]any{"events": gLocalEvents.Latest(r.URL.Query().Get("event_type"), limit)})
}

func handleDisplayThumb(w http.ResponseWriter, r *http.Request) {
	path, ok := gLocalEvents.ThumbnailPath(r.PathValue("id"))
	if !ok {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	http.ServeFile(w, r, path)
}
