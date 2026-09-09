package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"
)

// GigE/MVS live preview is WebRTC: the native ai-edge-ingest-manager grabs
// frames off the camera it already owns, encodes H.264, and streams SRTP media
// straight to the browser. This file only relays SDP/ICE signalling — media
// never transits the Agent.
//
//   GET  /api/gige/preview/events?camera_key=X   SSE; owns the session lifetime
//   POST /api/gige/preview/answer  {session_id, sdp}
//   POST /api/gige/preview/ice     {session_id, candidate, mline}
//   POST /api/gige/preview/stop    {session_id}

// handleGigEPreviewEvents starts one preview session and streams its signalling
// to the browser as Server-Sent Events. The session lives exactly as long as
// this request: when the browser closes the EventSource the preview is stopped
// and the camera released.
func handleGigEPreviewEvents(w http.ResponseWriter, r *http.Request) {
	runtime, ok := gigeRuntime(w)
	if !ok {
		return
	}
	cam := savedGigE(r.URL.Query().Get("camera_key"))
	if cam == nil {
		writeError(w, "saved GigE camera was not found", http.StatusNotFound)
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}

	sessionID := fmt.Sprintf("gige-preview-%d", time.Now().UnixNano())
	ch, err := runtime.StartMVSPreview(r.Context(), sessionID, *cam)
	if err != nil {
		writeError(w, err.Error(), http.StatusBadGateway)
		return
	}
	// The stop_preview control write must still go out after the SSE request is
	// torn down, so it runs on a context detached from r's cancellation.
	defer runtime.StopPreview(context.WithoutCancel(r.Context()), sessionID)

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Connection", "keep-alive")
	writeSSE(w, flusher, "session", map[string]string{"session_id": sessionID})

	keepalive := time.NewTicker(20 * time.Second)
	defer keepalive.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-keepalive.C:
			if _, err := w.Write([]byte(": keepalive\n\n")); err != nil {
				return
			}
			flusher.Flush()
		case line, open := <-ch:
			if !open {
				return
			}
			switch line.Type {
			case "preview_offer":
				writeSSE(w, flusher, "offer", map[string]string{"sdp": line.SDP})
			case "preview_ice":
				writeSSE(w, flusher, "ice", map[string]any{"candidate": line.Candidate, "mline": line.MLine})
			case "preview_state":
				writeSSE(w, flusher, "state", map[string]string{"state": line.State, "reason": line.Reason})
				if line.State == "failed" || line.State == "closed" {
					return
				}
			}
		}
	}
}

func handleGigEPreviewAnswer(w http.ResponseWriter, r *http.Request) {
	runtime, ok := gigeRuntime(w)
	if !ok {
		return
	}
	var body struct {
		SessionID string `json:"session_id"`
		SDP       string `json:"sdp"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, "invalid JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	if err := runtime.SendPreviewAnswer(r.Context(), body.SessionID, body.SDP); err != nil {
		writeError(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]string{"ok": "true"})
}

func handleGigEPreviewICE(w http.ResponseWriter, r *http.Request) {
	runtime, ok := gigeRuntime(w)
	if !ok {
		return
	}
	var body struct {
		SessionID string `json:"session_id"`
		Candidate string `json:"candidate"`
		MLine     int    `json:"mline"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, "invalid JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	// Chromium hides host addresses behind an mDNS *.local candidate. libnice
	// on a routed/headless Edge cannot resolve that browser-local name, so ICE
	// remains in checking forever. This signalling request is authenticated and
	// arrives directly from the peer; use its transport address for that host
	// candidate while retaining Chrome's UDP port and all other attributes.
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		parts := strings.Fields(body.Candidate)
		if len(parts) >= 6 && strings.HasSuffix(strings.ToLower(parts[4]), ".local") {
			parts[4] = host
			body.Candidate = strings.Join(parts, " ")
		}
	}
	if err := runtime.SendPreviewICE(r.Context(), body.SessionID, body.Candidate, body.MLine); err != nil {
		writeError(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]string{"ok": "true"})
}

func handleGigEPreviewStop(w http.ResponseWriter, r *http.Request) {
	runtime, ok := gigeRuntime(w)
	if !ok {
		return
	}
	var body struct {
		SessionID string `json:"session_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, "invalid JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	runtime.StopPreview(r.Context(), body.SessionID)
	writeJSON(w, map[string]string{"ok": "true"})
}

func writeSSE(w http.ResponseWriter, flusher http.Flusher, event string, payload any) {
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, data)
	flusher.Flush()
}
