package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// Edge-local live view (GET /live): the same native WebRTC preview the
// frontend's /live uses, but signalled over this server instead of the
// backend relay, so an operator on the factory LAN gets a smooth stream even
// when the backend or the WAN is down. Media still goes runtime -> browser
// directly; this process only relays SDP/ICE and the AI overlay.
//
// One Server-Sent Events request owns one session: it starts the native
// viewer leg, streams offer/ICE/overlay/state to the browser, and stops the
// leg when the request ends (tab closed, reload, network drop). The browser
// sends its answer and ICE candidates back with POST.

//go:embed web/live.html
var localLivePage []byte

//go:embed web/live_socket.js
var localLiveSocketScript []byte

// A display can hold several live widgets; each viewer shares the camera's
// one preview encoder and only adds a payloader/WebRTC peer.
// The cap is a safety bound, not a tuned capacity: raised from 4 to 10 on 2026-11-24 at the
// operator's request. Whether one Edge sustains 10 simultaneous views is unmeasured.
const maxLocalLiveSessions = 10

type localLiveSession struct {
	id        string
	cameraKey string
}

type localLiveRegistry struct {
	mu       sync.Mutex
	sessions map[string]*localLiveSession
}

var gLocalLive = &localLiveRegistry{sessions: map[string]*localLiveSession{}}

func (r *localLiveRegistry) add(s *localLiveSession) error {
	bundleMaintenance.RLock()
	defer bundleMaintenance.RUnlock()
	if bundleInstalling.Load() {
		return fmt.Errorf("device update is installing")
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.sessions) >= maxLocalLiveSessions {
		return fmt.Errorf("at most %d local live views can run at once", maxLocalLiveSessions)
	}
	r.sessions[s.id] = s
	return nil
}

func (r *localLiveRegistry) remove(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.sessions, id)
}

func (r *localLiveRegistry) has(id string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.sessions[id]
	return ok
}

func registerLocalLiveRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/live/socket", handleLocalLiveSocket)
	mux.HandleFunc("GET /api/live/socket.js", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(localLiveSocketScript)
	})
	mux.HandleFunc("GET /live", handleLocalLivePage)
	mux.HandleFunc("GET /api/live/cameras", handleLocalLiveCameras)
	mux.HandleFunc("GET /api/live/stream", handleLocalLiveStream)
	mux.HandleFunc("POST /api/live/sessions/{id}/signals", handleLocalLiveSignal)
}

func handleLocalLivePage(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(localLivePage)
}

type localLiveCamera struct {
	Key         string   `json:"key"`
	SourceType  string   `json:"source_type"`
	State       string   `json:"state,omitempty"`
	FPS         float64  `json:"fps,omitempty"`
	Deployments []string `json:"deployments"` // running branches on this camera, for AI mode
}

// handleLocalLiveCameras lists configured cameras with their ingest state and
// the Workflow deployments running on each. No credentials or URLs.
func handleLocalLiveCameras(w http.ResponseWriter, _ *http.Request) {
	cfg := gConfig.Load()
	status := map[string]IngestCameraStatus{}
	deployments := map[string][]string{}
	if gIngestManager != nil {
		cameras, _, _ := gIngestManager.Snapshot()
		for _, c := range cameras {
			status[c.CameraKey] = c
		}
		for _, b := range gIngestManager.BranchSnapshot() {
			if b.State != "attached" && b.State != "running" {
				continue
			}
			for _, key := range b.Cameras {
				deployments[key] = append(deployments[key], b.DeploymentID)
			}
		}
	}
	out := make([]localLiveCamera, 0, len(cfg.Cameras))
	for _, c := range cfg.Cameras {
		cam := localLiveCamera{Key: c.Key, SourceType: c.sourceType(), Deployments: deployments[c.Key]}
		if cam.Deployments == nil {
			cam.Deployments = []string{}
		}
		if s, ok := status[c.Key]; ok {
			cam.State, cam.FPS = s.State, s.FPS
		}
		out = append(out, cam)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	writeJSON(w, map[string]any{"cameras": out, "runtime_up": gIngestManager != nil})
}

// handleLocalLiveStream runs one live view for as long as the request stays open.
func handleLocalLiveStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	// Always answer as an event stream: EventSource cannot read an error
	// response body, so start-up problems travel as a "failure" event.
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	send := func(event string, data any) bool {
		payload, err := json.Marshal(data)
		if err != nil {
			return true
		}
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, payload); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}
	fail := func(message string) { send("failure", map[string]string{"error": message}) }
	if gIngestManager == nil {
		fail("live view needs the native ingest runtime (SINGLE_INGEST_V2)")
		return
	}
	cameraKey := strings.TrimSpace(r.URL.Query().Get("camera"))
	mode := r.URL.Query().Get("mode")
	deploymentID := strings.TrimSpace(r.URL.Query().Get("deployment"))
	if mode == "" {
		mode = "raw"
	}
	if mode != "raw" && mode != "ai" {
		fail("mode must be raw or ai")
		return
	}
	if mode == "ai" && deploymentID == "" {
		fail("AI overlay needs a running deployment on this camera")
		return
	}
	cfg := gConfig.Load()
	cam := lookupCamera(cfg, cameraKey)
	if cam == nil {
		fail("camera not found in local config")
		return
	}
	sessionID, err := randomUUID()
	if err != nil {
		fail("could not create session")
		return
	}
	session := &localLiveSession{id: sessionID, cameraKey: cameraKey}
	if err := gLocalLive.add(session); err != nil {
		fail(err.Error())
		return
	}
	defer gLocalLive.remove(sessionID)

	ctx := r.Context()
	var native <-chan ingestStatusLine
	if cam.sourceType() == "gige_mvs" && cam.GigE != nil {
		native, err = gIngestManager.StartMVSPreviewMode(ctx, sessionID, *cam.GigE, mode, deploymentID)
	} else {
		native, err = gIngestManager.StartPreviewMode(ctx, sessionID, cameraKey, mode, deploymentID)
	}
	if err != nil {
		fail(err.Error())
		return
	}
	started := time.Now()
	exitReason := "unknown"
	log.Printf("[local-live] session %s: started camera=%s mode=%s client=%s", sessionID, cameraKey, mode, requestHost(r))
	defer func() {
		stopCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		stopResult := "stop_preview sent"
		if err := gIngestManager.StopPreview(stopCtx, sessionID); err != nil {
			stopResult = "stop_preview NOT delivered: " + err.Error()
		}
		log.Printf("[local-live] session %s: ended after %s — %s; %s",
			sessionID, time.Since(started).Round(time.Second), exitReason, stopResult)
	}()

	if !send("session", map[string]string{"id": sessionID, "camera": cameraKey, "mode": mode}) {
		exitReason = "browser went away before the session started"
		return
	}

	keepalive := time.NewTicker(15 * time.Second)
	defer keepalive.Stop()
	for {
		select {
		case <-ctx.Done():
			exitReason = "browser closed the view"
			return
		case <-keepalive.C:
			if _, err := fmt.Fprint(w, ": keepalive\n\n"); err != nil {
				exitReason = "browser connection lost"
				return
			}
			flusher.Flush()
		case line, ok := <-native:
			if !ok {
				exitReason = "native preview ended"
				fail("preview ended on the Edge")
				return
			}
			var delivered bool
			switch line.Type {
			case "preview_offer":
				delivered = send("offer", map[string]string{"sdp": line.SDP})
			case "preview_ice":
				delivered = send("ice", map[string]any{"candidate": line.Candidate, "mline": line.MLine})
			case "preview_overlay":
				delivered = send("overlay", line.Metadata)
			case "preview_state":
				delivered = send("state", map[string]string{"state": line.State, "reason": line.Reason})
				if line.State == "failed" || line.State == "closed" {
					exitReason = "native reported " + line.State + ": " + line.Reason
					return
				}
			default:
				delivered = true
			}
			if !delivered {
				exitReason = "browser connection lost"
				return
			}
		}
	}
}

type localLiveSignal struct {
	Kind      string `json:"kind"` // answer | ice
	SDP       string `json:"sdp"`
	Candidate string `json:"candidate"`
	MLine     int    `json:"mline"`
}

func handleLocalLiveSignal(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !gLocalLive.has(id) || gIngestManager == nil {
		writeError(w, "live view not found", http.StatusNotFound)
		return
	}
	var signal localLiveSignal
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&signal); err != nil {
		writeError(w, "invalid JSON", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	var err error
	switch signal.Kind {
	case "answer":
		if strings.TrimSpace(signal.SDP) == "" {
			writeError(w, "answer needs sdp", http.StatusBadRequest)
			return
		}
		err = gIngestManager.SendPreviewAnswer(ctx, id, signal.SDP)
	case "ice":
		candidate := replaceMDNSCandidate(signal.Candidate, requestHost(r))
		err = gIngestManager.SendPreviewICE(ctx, id, candidate, signal.MLine)
	default:
		writeError(w, "kind must be answer or ice", http.StatusBadRequest)
		return
	}
	if err != nil {
		writeError(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	writeJSON(w, map[string]bool{"accepted": true})
}

// replaceMDNSCandidate swaps Chromium's mDNS host name (".local") in a host
// candidate for the browser's real LAN address, which the Edge can reach but
// cannot resolve by name. Same rule as the backend relay applies.
func replaceMDNSCandidate(candidate, clientHost string) string {
	parts := strings.Fields(candidate)
	ip := net.ParseIP(clientHost)
	// Loopback means the page came through a tunnel (ssh -L): that address is
	// the Edge itself, so leave the candidate for ICE to learn the real peer.
	if len(parts) < 8 || parts[6] != "typ" || parts[7] != "host" ||
		!strings.HasSuffix(strings.ToLower(parts[4]), ".local") || ip == nil || ip.IsLoopback() {
		return candidate
	}
	parts[4] = clientHost
	return strings.Join(parts, " ")
}

func requestHost(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
