package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"time"
)

// requireWebAuth gates the whole local UI behind HTTP Basic auth. Everything
// this server exposes is sensitive: it can install the device's API token,
// rewrite camera bindings (credentials included), and trigger registration.
//
// An unset WEB_PASSWORD denies every request instead of falling through to an
// open server — a config mistake must fail closed, not silently publish the
// device's controls to the LAN.
func requireWebAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cfg := gConfig.Load()
		if cfg.WebPassword == "" {
			writeError(w, "web UI is locked: WEB_PASSWORD is not set", http.StatusServiceUnavailable)
			return
		}
		user, pass, ok := r.BasicAuth()
		// Constant-time on both fields so neither can be recovered by timing.
		userOK := subtle.ConstantTimeCompare([]byte(user), []byte(cfg.WebUsername)) == 1
		passOK := subtle.ConstantTimeCompare([]byte(pass), []byte(cfg.WebPassword)) == 1
		if !ok || !userOK || !passOK {
			w.Header().Set("WWW-Authenticate", `Basic realm="TIANYAN Edge Agent", charset="UTF-8"`)
			writeError(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func StartWebServer(port string) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /", handleUI)
	mux.HandleFunc("GET /api/status", handleStatus)
	mux.HandleFunc("GET /api/config", handleGetConfig)
	mux.HandleFunc("GET /api/gige/discover", handleDiscoverGigE)
	mux.HandleFunc("POST /api/gige/apply", handleApplyGigE)
	mux.HandleFunc("POST /api/gige/read", handleReadGigE)
	mux.HandleFunc("GET /api/gige/preview/events", handleGigEPreviewEvents)
	mux.HandleFunc("POST /api/gige/preview/answer", handleGigEPreviewAnswer)
	mux.HandleFunc("POST /api/gige/preview/ice", handleGigEPreviewICE)
	mux.HandleFunc("POST /api/gige/preview/stop", handleGigEPreviewStop)
	mux.HandleFunc("POST /api/config", handleSaveConfig)
	mux.HandleFunc("POST /api/token", handleSaveToken)
	mux.HandleFunc("POST /api/register", handleRegister)

	addr := ":" + port
	if gConfig.Load().WebPassword == "" {
		log.Printf("[web] WEB_PASSWORD is not set — the UI will refuse every request until it is")
	}
	log.Printf("[web] UI available at http://localhost%s", addr)
	if err := http.ListenAndServe(addr, requireWebAuth(mux)); err != nil {
		log.Fatalf("[web] %v", err)
	}
}

// ── API handlers ─────────────────────────────────────────────────────────────

func handleStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, gState.Snapshot())
}

func handleGetConfig(w http.ResponseWriter, r *http.Request) {
	cfg := gConfig.Load()
	// FileConfig carries no secrets by construction. has_api_token lets the UI
	// show whether a token is installed without ever exposing its value.
	writeJSON(w, struct {
		FileConfig
		HasAPIToken bool `json:"has_api_token"`
	}{FileConfig: cfg.FileConfig, HasAPIToken: cfg.APIToken != ""})
}

// gigeRuntime returns the native ingest process, which owns the MVS camera
// handle. GigE config requires SINGLE_INGEST_V2 — without it there is no
// process to talk to.
func gigeRuntime(w http.ResponseWriter) (*IngestManager, bool) {
	if gIngestManager == nil {
		writeError(w, "GigE cameras require SINGLE_INGEST_V2 to be enabled on this Edge", http.StatusServiceUnavailable)
		return nil, false
	}
	return gIngestManager, true
}

// savedGigE finds a configured gige_mvs camera by key.
func savedGigE(key string) *GigECameraConfig {
	for _, camera := range gConfig.Load().Cameras {
		if camera.Key == strings.TrimSpace(key) && camera.sourceType() == "gige_mvs" && camera.GigE != nil {
			return camera.GigE
		}
	}
	return nil
}

// handleDiscoverGigE runs broadcast discovery in the native runtime, behind the
// same local Basic Auth boundary as all camera configuration.
func handleDiscoverGigE(w http.ResponseWriter, r *http.Request) {
	runtime, ok := gigeRuntime(w)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	devices, err := runtime.MVSDiscover(ctx)
	if err != nil {
		writeError(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	writeJSON(w, map[string]any{"devices": devices})
}

func handleApplyGigE(w http.ResponseWriter, r *http.Request) {
	runtime, ok := gigeRuntime(w)
	if !ok {
		return
	}
	var body struct {
		CameraKey  string `json:"camera_key"`
		Reset      bool   `json:"reset"`
		FullFrame  bool   `json:"full_frame"`
		Live       bool   `json:"live"`
		AutoConfig bool   `json:"auto_config"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, "invalid JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	cam := savedGigE(body.CameraKey)
	if cam == nil {
		writeError(w, "saved GigE camera was not found", http.StatusNotFound)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()
	var result gigeApplyResult
	var err error
	if body.Live {
		result, err = runtime.MVSLiveApply(ctx, *cam, body.AutoConfig)
	} else {
		result, err = runtime.MVSApply(ctx, *cam, body.Reset, body.FullFrame)
	}
	if err != nil {
		writeError(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, result)
}

func handleReadGigE(w http.ResponseWriter, r *http.Request) {
	runtime, ok := gigeRuntime(w)
	if !ok {
		return
	}
	var body struct {
		CameraKey string `json:"camera_key"`
		Live      bool   `json:"live"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, "invalid JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	cam := savedGigE(body.CameraKey)
	if cam == nil {
		writeError(w, "saved GigE camera was not found", http.StatusNotFound)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	var result gigeReadResult
	var err error
	if body.Live {
		result, err = runtime.MVSLiveRead(ctx, *cam)
	} else {
		result, err = runtime.MVSRead(ctx, *cam)
	}
	if err != nil {
		writeError(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, result)
}

func handleSaveConfig(w http.ResponseWriter, r *http.Request) {
	var fc FileConfig
	if err := json.NewDecoder(r.Body).Decode(&fc); err != nil {
		writeError(w, "invalid JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	if fc.ServerURL == "" || fc.EdgeKey == "" {
		writeError(w, "server_url and edge_key are required", http.StatusBadRequest)
		return
	}
	if fc.HeartbeatInterval <= 0 {
		fc.HeartbeatInterval = 30
	}
	if err := validateCameraConfigs(fc.Cameras); err != nil {
		writeError(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := SaveFileConfig(fc); err != nil {
		writeError(w, "save failed: "+err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]string{"ok": "true", "message": "Settings saved — takes effect on next heartbeat"})
}

func handleRegister(w http.ResponseWriter, r *http.Request) {
	cfg := gConfig.Load()
	if cfg.APIToken != "" {
		writeError(w, "already registered", http.StatusConflict)
		return
	}
	if cfg.RegistrationSecret == "" {
		writeError(w, "REGISTRATION_SECRET env is not set", http.StatusServiceUnavailable)
		return
	}
	client := NewClient(cfg.ServerURL)
	token, err := client.Register(cfg)
	if err != nil {
		writeError(w, "registration failed: "+err.Error(), http.StatusBadGateway)
		return
	}
	next := *cfg
	next.APIToken = token
	gConfig.Store(&next)
	if err := saveToken(cfg.TokenFile, token); err != nil {
		writeError(w, "registered, but saving the token failed: "+err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]string{"ok": "true", "message": "Registered successfully"})
}

// handleSaveToken stores a per-device API token that was issued elsewhere —
// the one shown exactly once when someone creates the Edge from the platform's
// Edge tab. Without this, adopting a pre-created Edge means hand-copying the
// token into the token file as root, and self-registration is not an
// alternative: it always INSERTs and edge_key is UNIQUE, so it would either
// fail or create a duplicate Edge.
//
// Write-only by design. The token lands in the 0600 token file, never in
// config.json (0644, and echoed back wholesale by GET /api/config), and no
// handler ever returns it — callers can only learn whether one is set.
func handleSaveToken(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, "invalid JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	token := strings.TrimSpace(body.Token)
	if token == "" {
		writeError(w, "token is required", http.StatusBadRequest)
		return
	}
	cfg := gConfig.Load()
	if err := saveToken(cfg.TokenFile, token); err != nil {
		writeError(w, "saving the token failed: "+err.Error(), http.StatusInternalServerError)
		return
	}
	next := *cfg
	next.APIToken = token
	gConfig.Store(&next)
	writeJSON(w, map[string]string{"ok": "true", "message": "Token saved — the next heartbeat will use it"})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, msg string, code int) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

// ── HTML UI ──────────────────────────────────────────────────────────────────

func handleUI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Write([]byte(uiHTML))
}

const uiHTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Edge Agent</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#F7F7F5;color:#1A1A1A;min-height:100vh}
header{background:#1A1A1A;color:#fff;padding:16px 24px;display:flex;align-items:center;gap:12px}
header h1{font-size:16px;font-weight:700;letter-spacing:.3px}
.badge{font-size:11px;font-weight:700;padding:3px 10px;border-radius:90px}
.badge.online{background:#007A5A;color:#fff}
.badge.offline{background:#CC4117;color:#fff}
.badge.unknown{background:#696969;color:#fff}
main{width:100%;max-width:960px;margin:0 auto;padding:24px 20px 40px;display:flex;flex-direction:column;gap:18px}
.card{background:#fff;border:1px solid #E6E6E6;border-radius:14px;overflow:hidden}
.card-header{padding:14px 18px;border-bottom:1px solid #F0F0EE;display:flex;justify-content:space-between;align-items:center}
.card-header h2{font-size:13px;font-weight:700}
.card-body{padding:20px}
.stat-row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-bottom:4px}
.stat{background:#F7F7F5;border-radius:10px;padding:12px 14px}
.stat-label{font-size:10px;font-weight:700;color:#696969;text-transform:uppercase;letter-spacing:.6px;margin-bottom:4px}
.stat-value{font-size:18px;font-weight:700;color:#1A1A1A}
.stat-sub{font-size:11px;color:#696969;margin-top:2px}
.cam-list{display:flex;flex-direction:column;gap:8px}
.cam-row{display:flex;align-items:center;gap:10px;padding:10px 14px;background:#F7F7F5;border-radius:10px}
.cam-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0}
.cam-dot.ok{background:#007A5A}
.cam-dot.disconnected,.cam-dot.unknown{background:#CC4117}
.cam-info{flex:1;min-width:0}
.cam-key{font-size:12px;font-weight:700;color:#1A1A1A}
.cam-url{font-size:11px;color:#696969;font-family:monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cam-status{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px}
.cam-status.ok{color:#007A5A}
.cam-status.disconnected,.cam-status.unknown{color:#CC4117}
button.remove{background:none;border:none;cursor:pointer;color:#CC4117;font-size:16px;padding:2px 6px;border-radius:6px;line-height:1}
button.remove:hover{background:#FDF0EC}
.form-group{margin-bottom:16px;min-width:0}
.form-group:last-child{margin-bottom:0}
label{display:block;font-size:11px;font-weight:700;color:#696969;text-transform:uppercase;letter-spacing:.5px;margin-bottom:5px}
input,select{width:100%;min-width:0;height:42px;padding:0 13px;border:1px solid #DADAD7;border-radius:9px;font-size:14px;color:#1A1A1A;background:#fff;outline:none;transition:border .15s,box-shadow .15s}
input:focus,select:focus{border-color:#1A1A1A}
.settings-section{padding-bottom:20px;margin-bottom:20px;border-bottom:1px solid #F0F0EE}
.settings-section:last-of-type{border-bottom:0;margin-bottom:0;padding-bottom:0}
.section-title{font-size:13px;font-weight:700;margin-bottom:4px}
.section-copy{font-size:12px;line-height:1.5;color:#696969;margin-bottom:14px}
.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px}
.span-2{grid-column:1/-1}
.field-hint{display:block;font-size:11px;line-height:1.4;color:#858585;margin-top:6px}
.add-cam{display:grid;grid-template-columns:120px 1fr auto;gap:8px;align-items:end;margin-top:10px}
.add-cam input{height:36px}
.token-row{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-items:center}
.token-row input{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;letter-spacing:.1px}
.camera-editor-row{display:grid;grid-template-columns:minmax(130px,.35fr) minmax(260px,1fr) auto;gap:8px;align-items:center}
.camera-card{border:1px solid #E6E6E6;border-radius:12px;padding:14px;background:#fff}
.camera-card-top{display:flex;gap:10px;align-items:center}.camera-card-title{font-size:13px;font-weight:700;flex:1}.source-pill{font-size:10px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;padding:4px 8px;border-radius:20px;background:#EEF2FF;color:#3347A8}.source-pill.gige{background:#E6F4EF;color:#007A5A}
.camera-meta{font-size:11px;color:#696969;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;margin:7px 0 10px;word-break:break-all}.camera-card details{margin-top:10px}.camera-card summary{font-size:12px;font-weight:700;cursor:pointer;color:#444}.camera-card details .form-grid{margin-top:12px}.camera-empty{border:1px dashed #DADAD7;border-radius:10px;padding:18px;text-align:center;font-size:12px;color:#696969}
.source-picker{display:grid;grid-template-columns:150px minmax(0,1fr);gap:10px;align-items:end}.gige-setup{display:none;margin-top:12px;padding:14px;border:1px solid #BFE7D8;background:#F3FBF7;border-radius:10px}.gige-setup.show{display:block}.gige-toolbar{display:flex;gap:8px;align-items:center;margin-bottom:12px;flex-wrap:wrap}.gige-result{font-size:11px;color:#49645a}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 18px;border-radius:90px;font-size:13px;font-weight:700;cursor:pointer;border:none;transition:opacity .15s}
.btn:disabled{opacity:.5;cursor:not-allowed}
.btn-primary{background:#FFD000;color:#1A1A1A}
.btn-primary:hover:not(:disabled){background:#f0c300}
.btn-outline{background:#fff;color:#1A1A1A;border:2px solid #1A1A1A}
.btn-outline:hover:not(:disabled){background:#F7F7F5}
.btn-danger{background:#fff;color:#CC4117;border:2px solid #CC4117}
.btn-sm{padding:5px 12px;font-size:12px}
.actions{display:flex;gap:8px;margin-top:18px;flex-wrap:wrap}
.toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);padding:10px 20px;border-radius:90px;font-size:13px;font-weight:700;color:#fff;opacity:0;pointer-events:none;transition:opacity .3s;z-index:999}
.toast.show{opacity:1}
.toast.ok{background:#007A5A}
.toast.err{background:#CC4117}
.section-hint{font-size:11px;color:#696969;margin-top:6px}
.registered-badge{font-size:11px;font-weight:700;color:#007A5A;background:#E6F4EF;padding:3px 10px;border-radius:90px}
.not-registered{font-size:11px;font-weight:700;color:#CC4117;background:#FDF0EC;padding:3px 10px;border-radius:90px}
@media(max-width:680px){
  main{padding:14px 10px 28px}
  header{padding:14px 16px}
  .card-body{padding:16px}
  .stat-row{grid-template-columns:1fr}
  .form-grid{grid-template-columns:1fr}
  .span-2{grid-column:auto}
  .add-cam,.camera-editor-row,.token-row{grid-template-columns:1fr}
  .source-picker{grid-template-columns:1fr}
  .add-cam .btn,.token-row .btn{width:100%;min-height:42px}
  .actions{flex-direction:column}
  .actions .btn{width:100%;min-height:42px}
}
</style>
</head>
<body>
<header>
  <h1>&#x25CF; Edge Agent</h1>
  <span id="hdrBadge" class="badge unknown">Connecting&#x2026;</span>
  <span style="flex:1"></span>
  <span style="font-size:11px;color:#aaa" id="hdrEdgeKey"></span>
</header>

<main>
  <!-- Status -->
  <div class="card">
    <div class="card-header">
      <h2>Status</h2>
      <span id="regBadge" class="not-registered">Not registered</span>
    </div>
    <div class="card-body">
      <div class="stat-row">
        <div class="stat">
          <div class="stat-label">Last heartbeat</div>
          <div class="stat-value" id="statHB">&#x2014;</div>
          <div class="stat-sub" id="statHBTime"></div>
        </div>
        <div class="stat">
          <div class="stat-label">Model version</div>
          <div class="stat-value" id="statModel">&#x2014;</div>
        </div>
        <div class="stat">
          <div class="stat-label">Cameras</div>
          <div class="stat-value" id="statCams">&#x2014;</div>
          <div class="stat-sub" id="statCamsOk"></div>
        </div>
      </div>
      <div id="errBox" style="display:none;margin-top:12px;padding:10px 14px;background:#FDF0EC;border:1px solid rgba(204,65,23,.2);border-radius:10px;font-size:12px;color:#CC4117"></div>
    </div>
  </div>

  <!-- Settings -->
  <div class="card">
    <div class="card-header"><h2>Settings</h2></div>
    <div class="card-body">
      <div class="settings-section">
        <div class="section-title">Edge identity</div>
        <p class="section-copy">Connect this machine to the correct project and identify it in deployment screens.</p>
        <div class="form-grid">
          <div class="form-group">
            <label for="cfgName">Edge Name</label>
            <input id="cfgName" type="text" placeholder="traffic-stop" autocomplete="off">
            <span class="field-hint">Display name shown to operators.</span>
          </div>
          <div class="form-group">
            <label for="cfgEdgeKey">Edge Key</label>
            <input id="cfgEdgeKey" type="text" placeholder="traffic-stop-edge-01" autocomplete="off">
            <span class="field-hint">Stable identifier for this physical Edge.</span>
          </div>
          <div class="form-group">
            <label for="cfgProject">Project Key</label>
            <input id="cfgProject" type="text" placeholder="traffic-stop" autocomplete="off">
            <span class="field-hint">Must match the project key in the platform.</span>
          </div>
          <div class="form-group">
            <label for="cfgDevice">Device Type</label>
            <select id="cfgDevice">
              <option value="computer_runtime">computer_runtime (Jetson / PC)</option>
              <option value="mobile">mobile (Android / iOS)</option>
            </select>
          </div>
        </div>
      </div>

      <div class="settings-section">
        <div class="section-title">Connection</div>
        <p class="section-copy">Backend address, authentication token, and heartbeat behaviour.</p>
        <div class="form-grid">
          <div class="form-group span-2">
            <label for="cfgServer">Server URL</label>
            <input id="cfgServer" type="text" placeholder="https://ai.dxfa.srt/api/ai" autocomplete="url">
          </div>
          <div class="form-group">
            <label for="cfgInterval">Heartbeat Interval (seconds)</label>
            <input id="cfgInterval" type="number" min="5" max="300" placeholder="30">
          </div>
        </div>

      <!-- Camera config -->
      <div class="settings-section" style="margin-top:20px">
        <div class="section-title">Camera setup</div>
        <p class="section-copy">Choose how this Edge receives images. Workflows keep using the same Camera Key, whether the source is RTSP or a directly-connected GigE/MVS camera.</p>
        <div id="cfgCamList" class="cam-list" style="margin-bottom:16px"></div>
        <div class="camera-card" style="background:#F7F7F5">
          <div class="camera-card-title" style="margin-bottom:12px">Add camera</div>
          <div class="source-picker">
            <div class="form-group"><label for="newCamSource">Source</label><select id="newCamSource" onchange="toggleCameraSource()"><option value="rtsp">RTSP stream</option><option value="gige_mvs">GigE / MVS camera</option></select></div>
            <div class="form-group"><label for="newCamKey">Camera Key</label><input id="newCamKey" type="text" placeholder="e.g. inspection-line-01" autocomplete="off"><span class="field-hint">Used by the existing Edge Camera workflow node.</span></div>
          </div>
          <div id="rtspSetup" class="form-group"><label for="newCamUrl">RTSP URL</label><input id="newCamUrl" type="text" placeholder="rtsp://camera-ip:554/stream" autocomplete="off"><span class="field-hint">Credentials remain only on this Edge.</span></div>
          <div id="gigeSetup" class="gige-setup">
            <div class="gige-toolbar"><button class="btn btn-outline btn-sm" type="button" onclick="scanGigE()" id="btnScanGigE">Scan connected GigE cameras</button><span id="gigeScanResult" class="gige-result">Scan uses the local MVS SDK; it does not change camera settings.</span></div>
            <div class="form-group"><label for="newGigEDevice">Discovered camera</label><select id="newGigEDevice"><option value="">Scan to select a camera</option></select></div>
            <details><summary>Image defaults (optional)</summary><div class="form-grid"><div class="form-group"><label for="newExposure">Exposure (μs)</label><input id="newExposure" type="number" min="1" placeholder="Auto"></div><div class="form-group"><label for="newGain">Gain (dB)</label><input id="newGain" type="number" min="0" step="0.1" placeholder="0"></div><div class="form-group"><label for="newFrameRate">Frame rate</label><input id="newFrameRate" type="number" min="1" step="0.1" placeholder="Camera default"></div><div class="form-group"><label for="newPixelFormat">Pixel format</label><select id="newPixelFormat"><option value="">Camera default</option><option value="BayerRG8">BayerRG8</option><option value="RGB8">RGB8</option><option value="Mono8">Mono8</option></select></div></div></details>
          </div>
          <div class="actions" style="margin-top:12px"><button class="btn btn-outline btn-sm" type="button" onclick="addCam()">+ Add camera</button></div>
        </div>
      </div>

      <!-- API token: for an Edge that already exists on the platform. Paste the
           token shown once when it was created; self-registration cannot adopt
           an existing Edge. Never rendered back — only its presence is shown. -->
      <div class="form-group" style="margin-top:20px">
        <label for="cfgToken">API Token <span id="tokenState" class="section-hint"></span></label>
        <div class="token-row">
          <input id="cfgToken" type="password" autocomplete="new-password" spellcheck="false" placeholder="Paste the token shown when the Edge was created" onfocus="clearMaskedToken(this)" onblur="restoreMaskedToken(this)">
        </div>
        <span class="field-hint">Saved together with Settings. Stored locally and never displayed again.</span>
      </div>
      </div>

      <div class="actions">
        <button class="btn btn-primary" onclick="saveSettings()" id="btnSave">Save Settings</button>
        <button class="btn btn-outline" onclick="loadConfig()">Reset</button>
      </div>
      <p class="section-hint" id="saveHint"></p>
    </div>
  </div>
</main>

<div id="toast" class="toast"></div>

<script>
var cfgCameras = [];
var gigeDevices = [];
var gigeCaps = {}; // index -> {width_max,height_max} from the last Read; not persisted
var gigeCropApplied = {}; // applied hardware ROI stays configured but is not drawn over its own preview

(function() {
  loadStatus();
  loadConfig();
  setInterval(loadStatus, 5000);
})();

function loadStatus() {
  api('GET', '/api/status', null).then(function(s) {
    renderStatus(s);
  }).catch(function() {
    var b = document.getElementById('hdrBadge');
    b.className = 'badge offline';
    b.textContent = 'Offline';
  });
}

function renderStatus(s) {
  var badge = document.getElementById('hdrBadge');
  badge.textContent = s.heartbeat_ok ? 'Online' : 'Offline';
  badge.className = 'badge ' + (s.heartbeat_ok ? 'online' : 'offline');

  var regBadge = document.getElementById('regBadge');
  if (s.heartbeat_ok) {
    regBadge.textContent = 'Registered';
    regBadge.className = 'registered-badge';
  }

  document.getElementById('statHB').textContent = s.heartbeat_ok ? 'OK' : 'Error';
  if (s.last_heartbeat) {
    document.getElementById('statHBTime').textContent = timeAgo(new Date(s.last_heartbeat));
  }
  document.getElementById('statModel').textContent = s.model_version > 0 ? 'v' + s.model_version : '-';

  var cams = s.cameras || [];
  var okCount = cams.filter(function(c) { return c.status === 'ok'; }).length;
  document.getElementById('statCams').textContent = cams.length;
  document.getElementById('statCamsOk').textContent = cams.length > 0 ? okCount + ' ok' : '';

  var errBox = document.getElementById('errBox');
  if (s.last_error) {
    errBox.textContent = s.last_error;
    errBox.style.display = 'block';
  } else {
    errBox.style.display = 'none';
  }
}

function loadConfig() {
  api('GET', '/api/config', null).then(function(c) {
    document.getElementById('cfgName').value     = c.edge_name || '';
    document.getElementById('cfgEdgeKey').value  = c.edge_key || '';
    document.getElementById('cfgServer').value   = c.server_url || '';
    document.getElementById('cfgProject').value  = c.project_key || '';
    document.getElementById('cfgDevice').value   = c.device_type || 'computer_runtime';
    document.getElementById('cfgInterval').value = c.heartbeat_interval_sec || 30;
    document.getElementById('hdrEdgeKey').textContent = c.edge_key || '';
    // The token itself is never sent to the browser. Stars only communicate
    // that a token exists and must never be submitted as a replacement token.
    var tokenInput = document.getElementById('cfgToken');
    tokenInput.value = c.has_api_token ? '**************' : '';
    tokenInput.dataset.masked = c.has_api_token ? 'true' : 'false';
    tokenInput.dataset.installed = c.has_api_token ? 'true' : 'false';
    document.getElementById('tokenState').textContent = c.has_api_token ? '(installed)' : '(not set)';
    cfgCameras = (c.cameras || []).map(function(cam, index) {
      cam.source_type = cam.source_type || 'rtsp';
      if (cam.gige && cam.gige.crop_w > 0 && cam.gige.crop_h > 0) gigeCropApplied[index] = true;
      return cam;
    });
    renderCfgCameras();
  }).catch(function() { showToast('Failed to load config', 'err'); });
}

function renderCfgCameras() {
  var list = document.getElementById('cfgCamList');
  if (cfgCameras.length === 0) {
    list.innerHTML = '<div class="camera-empty">No cameras configured. Add an RTSP stream or scan a GigE camera below.</div>';
    return;
  }
  list.innerHTML = cfgCameras.map(function(c, i) {
    var gige = c.source_type === 'gige_mvs';
    var meta = gige ? ((c.gige && c.gige.model ? c.gige.model + ' · ' : '') + (c.gige && c.gige.serial_number ? c.gige.serial_number + ' · ' : '') + (c.gige && c.gige.device_ip || 'not selected')) : (c.rtsp_url || 'RTSP URL missing');
    var controls = gige ? '<details><summary>Image settings</summary><div class="form-grid">' +
      '<div class="form-group"><label title="Time the sensor collects light for each frame">Exposure (μs): <span id="exposureValue' + i + '">' + esc(exposureSliderValue(c.gige)) + '</span></label><input id="exposureSlider' + i + '" type="range" min="50" max="' + exposureSliderMax(c.gige) + '" step="50" value="' + esc(exposureSliderValue(c.gige)) + '" oninput="setGigELive(' + i + ',\'exposure_us\',this.value,\'exposureValue' + i + '\')" onchange="persistGigE(' + i + ')"><span class="field-hint">Limited by frame rate to avoid rejected values. Applies live.</span></div>' +
      '<div class="form-group"><label title="Analog/digital amplification">Gain (dB): <span id="gainValue' + i + '">' + esc(Number(c.gige && c.gige.gain_db || 0).toFixed(1)) + '</span></label><input id="gainSlider' + i + '" type="range" min="0" max="24" step="0.1" value="' + esc(c.gige && c.gige.gain_db || 0) + '" oninput="setGigELive(' + i + ',\'gain_db\',this.value,\'gainValue' + i + '\')" onchange="persistGigE(' + i + ')"><span class="field-hint">Raise only when exposure cannot be increased. Applies live.</span></div>' +
      '<div class="form-group"><label title="Maximum acquisition rate">Frame rate</label><input type="number" min="1" step="0.1" value="' + esc(n(c.gige && c.gige.frame_rate)) + '" oninput="setGigE(' + i + ',\'frame_rate\',this.value)"><span class="field-hint">Higher FPS increases bandwidth and GPU load.</span></div>' +
      '<div class="form-group"><label>Pixel format</label><select onchange="setGigE(' + i + ',\'pixel_format\',this.value)"><option value="">Camera default</option><option value="BayerRG8" ' + sel(c.gige && c.gige.pixel_format,'BayerRG8') + '>BayerRG8</option><option value="RGB8" ' + sel(c.gige && c.gige.pixel_format,'RGB8') + '>RGB8</option><option value="Mono8" ' + sel(c.gige && c.gige.pixel_format,'Mono8') + '>Mono8</option></select><span class="field-hint">Bayer formats are converted on the Edge; choose one supported by the camera.</span></div>' +
      '</div>' + cropSection(i) + '<div class="actions"><label style="text-transform:none;letter-spacing:0"><input type="checkbox" ' + checked(c.gige && c.gige.reverse_x) + ' onchange="setGigEBool(' + i + ',\'reverse_x\',this.checked)"> Flip horizontal</label><label style="text-transform:none;letter-spacing:0"><input type="checkbox" ' + checked(c.gige && c.gige.reverse_y) + ' onchange="setGigEBool(' + i + ',\'reverse_y\',this.checked)"> Flip vertical</label><button class="btn btn-outline btn-sm" type="button" onclick="toggleGigEPreview(' + i + ')">Live preview</button><button class="btn btn-outline btn-sm" type="button" onclick="readGigE(' + i + ')">Read from camera</button><button class="btn btn-primary btn-sm" type="button" onclick="applyGigE(' + i + ')">Apply to camera</button><button class="btn btn-danger btn-sm" type="button" onclick="resetGigE(' + i + ')">Reset image settings</button></div><div id="gigePreview' + i + '" style="display:none;margin-top:12px"><div style="position:relative;width:100%;max-width:960px"><video id="gigePreviewVideo' + i + '" autoplay muted playsinline style="display:block;width:100%;border-radius:8px;background:#111"></video><canvas id="gigePreviewCanvas' + i + '" style="position:absolute;left:0;top:0;width:100%;height:100%;cursor:crosshair;touch-action:none"></canvas><span id="gigePreviewFps' + i + '" style="position:absolute;right:8px;top:8px;padding:4px 8px;border-radius:12px;background:rgba(0,0,0,.68);color:#fff;font:600 11px ui-monospace,monospace;pointer-events:none">0.0 FPS</span></div><div class="field-hint" id="gigeCropHint' + i + '" style="margin-top:6px">Live WebRTC preview from the camera. Drag on it to draw the crop, then press Apply to camera.</div></div></details>' : '<details><summary>RTSP settings</summary><div class="form-group" style="margin-top:12px"><label>RTSP URL</label><input type="text" value="' + esc(c.rtsp_url || '') + '" oninput="cfgCameras[' + i + '].rtsp_url=this.value"></div></details>';
    return '<div class="camera-card"><div class="camera-card-top"><span class="source-pill ' + (gige ? 'gige' : '') + '">' + (gige ? 'GigE / MVS' : 'RTSP') + '</span><input aria-label="Camera key" type="text" value="' + esc(c.key) + '" style="height:32px;font-family:monospace;font-size:12px;max-width:260px" oninput="cfgCameras[' + i + '].key=this.value"><button class="remove" onclick="removeCam(' + i + ')" title="Remove camera">&#x2715;</button></div><div class="camera-meta">' + esc(meta) + '</div>' + controls + '</div>';
  }).join('');
}

function n(value) { return value === undefined || value === null || value === 0 ? '' : String(value); }
function exposureSliderMax(g) { var fps=Number(g&&g.frame_rate||0); return fps>0?Math.max(50,Math.floor((1000000/fps)*0.95/50)*50):100000; }
function exposureSliderValue(g) { return Math.min(Math.max(50,Number(g&&g.exposure_us||50)),exposureSliderMax(g)); }
function sel(value, option) { return value === option ? 'selected' : ''; }
function checked(value) { return value ? 'checked' : ''; }
function setGigE(index, field, value) {
  var g = cfgCameras[index].gige || (cfgCameras[index].gige = {});
  g[field] = field === 'pixel_format' ? value : (value === '' ? 0 : Number(value));
}
function setGigEBool(index, field, value) { var g = cfgCameras[index].gige || (cfgCameras[index].gige = {}); g[field] = value; }

var gigeLiveApplyTimers = {};
var gigePersistTimers = {};
var gigeAutoPollTimers = {};
// Dragging a slider fires oninput continuously. Keep that path in-memory + a
// throttled live camera apply only; do NOT rewrite the whole config file to
// eMMC (flash wear) or trigger a hot reload on every intermediate value. The
// final value is persisted once by persistGigE on the slider's change event.
function setGigELive(index, field, value, labelId) {
  clearInterval(gigeAutoPollTimers[index]); delete gigeAutoPollTimers[index];
  setGigE(index, field, value);
  var label = document.getElementById(labelId);
  if (label) label.textContent = field === 'gain_db' ? Number(value).toFixed(1) : String(Math.round(Number(value)));
  clearTimeout(gigeLiveApplyTimers[index]);
  gigeLiveApplyTimers[index] = setTimeout(function() {
    var camera = cfgCameras[index];
    api('POST', '/api/gige/apply', {camera_key:camera.key, live:true}).then(function(result) {
      if (result.warnings && result.warnings.length) showToast(result.warnings.join('; '), 'err');
    }).catch(function(e) { showToast(e.message || 'Live camera adjustment failed', 'err'); });
  }, 250);
}
// Fired once when the operator releases the slider: persist the settled value.
function persistGigE(index) {
  clearTimeout(gigePersistTimers[index]);
  gigePersistTimers[index] = setTimeout(function() {
    api('POST', '/api/config', currentSettingsBody())
      .catch(function(e) { showToast(e.message || 'Failed to save camera settings', 'err'); });
  }, 400);
}

function autoConfigGigE(index) {
  var camera = cfgCameras[index];
  if (!camera || !camera.key) { showToast('Save a camera key first', 'err'); return; }
  api('POST', '/api/gige/apply', {camera_key:camera.key, live:true, auto_config:true}).then(function(result) {
    var exposure = document.getElementById('exposureValue' + index), gain = document.getElementById('gainValue' + index);
    if (exposure) exposure.textContent = 'AUTO'; if (gain) gain.textContent = 'AUTO';
    showToast('Auto exposure and gain enabled', result.warnings && result.warnings.length ? 'err' : 'ok');
    clearInterval(gigeAutoPollTimers[index]);
    function syncAutoValues() {
      api('POST', '/api/gige/read', {camera_key:camera.key, live:true}).then(function(values) {
        var e=Number(values.exposure_us||0), g=Number(values.gain_db||0);
        camera.gige.exposure_us=e; camera.gige.gain_db=g;
        var es=document.getElementById('exposureSlider'+index), gs=document.getElementById('gainSlider'+index);
        var ev=document.getElementById('exposureValue'+index), gv=document.getElementById('gainValue'+index);
        if (es) { es.max=exposureSliderMax(camera.gige); es.value=Math.min(e,Number(es.max)); }
        if (gs) gs.value=g; if (ev) ev.textContent=Math.round(e)+' AUTO'; if (gv) gv.textContent=g.toFixed(1)+' AUTO';
      }).catch(function() {});
    }
    syncAutoValues(); gigeAutoPollTimers[index]=setInterval(syncAutoValues,750);
  }).catch(function(e) { showToast(e.message || 'Auto configuration failed', 'err'); });
}

function pct(v) { return Math.round((v || 0) * 100) + '%'; }
function round4(v) { return Math.round(v * 10000) / 10000; }

// cropSection renders the ROI tool: a plain-language readout plus the two
// actions. The operator never types pixels — they draw a rectangle on the live
// preview and the Edge resolves it against the sensor at apply time.
function cropSection(index) {
  return '<div class="form-group" style="margin-top:4px"><label>Crop / ROI</label>' +
    '<div class="crop-readout" id="cropReadout' + index + '" style="font-family:ui-monospace,Consolas,monospace;font-size:12px;color:#444;margin:2px 0 8px">' + esc(cropReadoutText(index)) + '</div>' +
    '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-outline btn-sm" type="button" onclick="startGigECropDraw(' + index + ')">Draw free crop</button>' +
    '<button class="btn btn-outline btn-sm" type="button" onclick="autoConfigGigE(' + index + ')">Auto exposure/gain</button></div>' +
    '<span class="field-hint">Draw any rectangle around the useful area. The camera snaps it to supported sensor increments when applied.</span></div>';
}

function cropReadoutText(index) {
  var g = (cfgCameras[index] && cfgCameras[index].gige) || {};
  var caps = gigeCaps[index] || {};
  if (g.crop_w > 0 && g.crop_h > 0) {
    var t = pct(g.crop_w) + ' × ' + pct(g.crop_h) + ' at ' + pct(g.crop_x) + ', ' + pct(g.crop_y);
    if (caps.width_max) t += ' — ≈' + Math.round(g.crop_w * caps.width_max) + '×' + Math.round(g.crop_h * caps.height_max) + ' px';
    return t;
  }
  return caps.width_max ? 'Full frame (' + caps.width_max + '×' + caps.height_max + ' px)' : 'Full frame';
}

function setGigECrop(index, x, y, w, h) {
  var g = cfgCameras[index].gige || (cfgCameras[index].gige = {});
  g.crop_x = round4(x); g.crop_y = round4(y); g.crop_w = round4(w); g.crop_h = round4(h);
  gigeCropApplied[index] = false;
  // Absolute pixels are recomputed by the Edge at apply time; drop any stale ones.
  g.width = 0; g.height = 0; g.offset_x = 0; g.offset_y = 0;
  var readout = document.getElementById('cropReadout' + index);
  if (readout) readout.textContent = cropReadoutText(index);
  redrawGigeCrop(index);
}

function startGigECropDraw(index) {
  if (!(gigeCaps[index] && gigeCaps[index].width_max && gigeCaps[index].height_max)) {
    ensureGigECaps(index, function() { startGigECropDraw(index); });
    return;
  }
  var container = document.getElementById('gigePreview' + index);
  if (!container || container.style.display === 'none') toggleGigEPreview(index);
  var hint = document.getElementById('gigeCropHint' + index);
  if (hint) { hint.style.color = '#B26A00'; setTimeout(function() { hint.style.color = ''; }, 1500); }
}

function ensureGigECaps(index, done) {
  var camera=cfgCameras[index];
  if (!camera || !camera.key) { showToast('Save a camera key first','err'); return; }
  api('POST','/api/gige/read',{camera_key:camera.key,live:true}).then(function(result){
    gigeCaps[index]={width_max:result.width_max||0,height_max:result.height_max||0};
    if (!gigeCaps[index].width_max) throw new Error('Camera did not report sensor size');
    done();
  }).catch(function(e){showToast(e.message||'Could not read camera size','err');});
}

function drawGigeCropRect(index, a, b) {
  var canvas = document.getElementById('gigePreviewCanvas' + index);
  if (!canvas) return;
  canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight;
  var ctx = canvas.getContext('2d');
  var W = canvas.width, H = canvas.height;
  var aa = sensorToPreview(index, a), bb = sensorToPreview(index, b);
  var x = Math.min(aa.x, bb.x) * W, y = Math.min(aa.y, bb.y) * H;
  var w = Math.abs(bb.x - aa.x) * W, h = Math.abs(bb.y - aa.y) * H;
  ctx.clearRect(0, 0, W, H);
  if (w < 2 || h < 2) return;
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(0, 0, W, H);
  ctx.clearRect(x, y, w, h);
  ctx.strokeStyle = '#FFD000'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
}

// The preview is 16:9 with the sensor image letterboxed inside it. Convert
// between preview coordinates and sensor coordinates so a crop drawn beside a
// black bar cannot shift the hardware ROI.
function previewFit(index) {
  var caps = gigeCaps[index] || {}, video = document.getElementById('gigePreviewVideo' + index);
  var sourceAspect = caps.width_max && caps.height_max ? caps.width_max / caps.height_max : 1;
  var previewAspect = video && video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
  if (sourceAspect < previewAspect) { var cw = sourceAspect / previewAspect; return {x:(1-cw)/2,y:0,w:cw,h:1}; }
  var ch = previewAspect / sourceAspect; return {x:0,y:(1-ch)/2,w:1,h:ch};
}
function sensorToPreview(index, p) { var f=previewFit(index); return {x:f.x+p.x*f.w,y:f.y+p.y*f.h}; }
function previewToSensor(index, p) { var f=previewFit(index); return {x:Math.min(1,Math.max(0,(p.x-f.x)/f.w)),y:Math.min(1,Math.max(0,(p.y-f.y)/f.h))}; }

function redrawGigeCrop(index) {
  var g = (cfgCameras[index] && cfgCameras[index].gige) || {};
  if (!gigeCropApplied[index] && g.crop_w > 0 && g.crop_h > 0) {
    drawGigeCropRect(index, {x: g.crop_x || 0, y: g.crop_y || 0}, {x: (g.crop_x || 0) + g.crop_w, y: (g.crop_y || 0) + g.crop_h});
  } else {
    var canvas = document.getElementById('gigePreviewCanvas' + index);
    if (canvas) { canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight; canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height); }
  }
}

function wireGigeCropCanvas(index) {
  var video = document.getElementById('gigePreviewVideo' + index);
  var canvas = document.getElementById('gigePreviewCanvas' + index);
  if (!canvas || canvas.dataset.wired) return;
  canvas.dataset.wired = '1';
  var drag = null;
  function at(e) {
    var r = canvas.getBoundingClientRect();
    var p = e.touches && e.touches.length ? e.touches[0] : e;
    return previewToSensor(index, {x: Math.min(1, Math.max(0, (p.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (p.clientY - r.top) / r.height))});
  }
  function down(e) {
    if (!(gigeCaps[index] && gigeCaps[index].width_max && gigeCaps[index].height_max)) {
      ensureGigECaps(index,function(){showToast('Camera size loaded. Draw again.','ok');}); return;
    }
    e.preventDefault();
    var p = at(e), g = cfgCameras[index].gige || {};
    var inside = g.crop_w > 0 && g.crop_h > 0 && p.x >= g.crop_x && p.x <= g.crop_x + g.crop_w && p.y >= g.crop_y && p.y <= g.crop_y + g.crop_h;
    drag = {start:p, mode:inside?'move':'draw', crop:{x:g.crop_x||0,y:g.crop_y||0,w:g.crop_w||0,h:g.crop_h||0}};
    canvas.style.cursor = inside ? 'move' : 'crosshair'; canvas.dataset.dragging = '1';
  }
  function movedCrop(p) {
    var dx=p.x-drag.start.x, dy=p.y-drag.start.y, c=drag.crop;
    return {x:Math.min(1-c.w,Math.max(0,c.x+dx)),y:Math.min(1-c.h,Math.max(0,c.y+dy)),w:c.w,h:c.h};
  }
  function move(e) {
    if (!drag) return; e.preventDefault(); var p=at(e);
    if (drag.mode === 'move') { var c=movedCrop(p); drawGigeCropRect(index,{x:c.x,y:c.y},{x:c.x+c.w,y:c.y+c.h}); }
    else drawGigeCropRect(index,drag.start,p);
  }
  function up(e) {
    if (!drag) return;
    var active=drag, start=active.start;
    var end = (e.changedTouches && e.changedTouches.length) ? at({clientX: e.changedTouches[0].clientX, clientY: e.changedTouches[0].clientY}) : at(e);
    if (active.mode === 'move') {
      var dx=end.x-active.start.x, dy=end.y-active.start.y, old=active.crop;
      var c={x:Math.min(1-old.w,Math.max(0,old.x+dx)),y:Math.min(1-old.h,Math.max(0,old.y+dy)),w:old.w,h:old.h};
      drag=null; delete canvas.dataset.dragging; canvas.style.cursor='crosshair'; setGigECrop(index,c.x,c.y,c.w,c.h); return;
    }
    drag=null; delete canvas.dataset.dragging; canvas.style.cursor='crosshair';
    var w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
    if (w < 0.02 || h < 0.02) { redrawGigeCrop(index); return; }
    setGigECrop(index, Math.min(start.x, end.x), Math.min(start.y, end.y), w, h);
  }
  canvas.addEventListener('mousedown', down); canvas.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  canvas.addEventListener('touchstart', down); canvas.addEventListener('touchmove', move); canvas.addEventListener('touchend', up);
  if (video) video.addEventListener('loadedmetadata', function() { if (!canvas.dataset.dragging) redrawGigeCrop(index); });
  redrawGigeCrop(index);
}

function applyGigE(index) {
  stopGigEPreview(index);
  var camera = cfgCameras[index];
  if (!camera || !camera.key) { showToast('Save a camera key first', 'err'); return; }
  // Persist the current card first so Apply always targets the values the
  // operator can see, rather than a stale config from a previous save.
  api('POST', '/api/config', currentSettingsBody()).then(function() {
    return api('POST', '/api/gige/apply', {camera_key:camera.key});
  }).then(function(result) {
    gigeCropApplied[index] = true;
    redrawGigeCrop(index);
    var message = result.applied && result.applied.length ? 'Applied: ' + result.applied.join(', ') : 'No values to apply';
    if (result.warnings && result.warnings.length) message += ' · ' + result.warnings.join('; ');
    showToast(message, result.warnings && result.warnings.length ? 'err' : 'ok');
  }).catch(function(e) { showToast(e.message || 'Camera apply failed', 'err'); });
}

function readGigE(index) {
  stopGigEPreview(index);
  var camera = cfgCameras[index];
  if (!camera || !camera.key) { showToast('Save a camera key first', 'err'); return; }
  api('POST', '/api/gige/read', {camera_key:camera.key}).then(function(result) {
    gigeCaps[index] = {width_max: result.width_max || 0, height_max: result.height_max || 0};
    camera.gige = Object.assign(camera.gige || {}, result);
    delete camera.gige.warnings; delete camera.gige.width_max; delete camera.gige.height_max;
    renderCfgCameras();
    showToast('Read current values from camera. Save Settings to keep them.', 'ok');
  }).catch(function(e) { showToast(e.message || 'Camera read failed', 'err'); });
}

function resetGigE(index) {
  stopGigEPreview(index);
  var camera = cfgCameras[index];
  if (!camera || !camera.key) { showToast('Save a camera key first', 'err'); return; }
  if (!confirm('Reset exposure, gain, crop and flip to camera defaults?')) return;
  api('POST', '/api/config', currentSettingsBody()).then(function() {
    return api('POST', '/api/gige/apply', {camera_key:camera.key, reset:true});
  }).then(function(result) {
    camera.gige = camera.gige || {};
    camera.gige.exposure_us = 0; camera.gige.gain_db = 0; camera.gige.frame_rate = 0;
    camera.gige.pixel_format = ''; camera.gige.width = 0; camera.gige.height = 0;
    camera.gige.offset_x = 0; camera.gige.offset_y = 0;
    camera.gige.crop_x = 0; camera.gige.crop_y = 0; camera.gige.crop_w = 0; camera.gige.crop_h = 0;
    camera.gige.reverse_x = false; camera.gige.reverse_y = false;
    renderCfgCameras();
    var message = result.applied && result.applied.length ? 'Reset: ' + result.applied.join(', ') : 'Camera defaults restored';
    if (result.warnings && result.warnings.length) message += ' — ' + result.warnings.join('; ');
    showToast(message, result.warnings && result.warnings.length ? 'err' : 'ok');
  }).catch(function(e) { showToast(e.message || 'Camera reset failed', 'err'); });
}

var gigePreviewRTC = {}; // index -> {pc, es, sessionId}

function toggleGigEPreview(index) {
  var container = document.getElementById('gigePreview' + index);
  if (container.style.display !== 'none') { stopGigEPreview(index); return; }
  var camera = cfgCameras[index];
  if (!camera || !camera.key) { showToast('Save a camera key first', 'err'); return; }
  container.style.display = 'block';
  wireGigeCropCanvas(index);
  startGigEPreviewRTC(index, camera.key);
}

// WebRTC: the native runtime sends the offer, the browser answers. Media is
// SRTP straight from the Edge; only SDP/ICE cross the Agent (via SSE + POST).
function startGigEPreviewRTC(index, cameraKey) {
  stopGigEPreviewRTC(index);
  var video = document.getElementById('gigePreviewVideo' + index);
  var hint = document.getElementById('gigeCropHint' + index);
  var pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
  var state = { pc: pc, es: null, sessionId: '', remoteReady: false, remoteICE: [], fpsHandle: 0 };
  gigePreviewRTC[index] = state;
  pc.ontrack = function(e) {
    if (!video) return;
    // GStreamer's webrtcbin may omit an msid, in which case browsers deliver
    // a valid track with event.streams empty. Attach that track explicitly or
    // the <video> remains black even though ICE and RTP are healthy.
    video.srcObject = e.streams && e.streams[0] ? e.streams[0] : new MediaStream([e.track]);
    video.play().catch(function(err) {
      showToast('Preview playback blocked: ' + (err.message || err), 'err');
    });
    startGigEFpsMeter(index, video, state);
  };
  pc.onconnectionstatechange = function() {
    if (hint) hint.textContent = 'WebRTC: ' + pc.connectionState;
  };
  pc.oniceconnectionstatechange = function() {
    if (hint) hint.textContent = 'WebRTC ICE: ' + pc.iceConnectionState;
  };
  pc.onicecandidate = function(e) {
    if (!state.sessionId) return;
    api('POST', '/api/gige/preview/ice', {
      session_id: state.sessionId,
      candidate: e.candidate ? e.candidate.candidate : '',
      mline: e.candidate ? (e.candidate.sdpMLineIndex || 0) : 0
    }).catch(function() {});
  };
  var es = new EventSource('/api/gige/preview/events?camera_key=' + encodeURIComponent(cameraKey));
  state.es = es;
  es.addEventListener('session', function(ev) { state.sessionId = JSON.parse(ev.data).session_id; });
  es.addEventListener('offer', function(ev) {
    var sdp = JSON.parse(ev.data).sdp;
    pc.setRemoteDescription({ type: 'offer', sdp: sdp })
      .then(function() {
        state.remoteReady = true;
        var queued = state.remoteICE.splice(0);
        return Promise.all(queued.map(function(candidate) { return pc.addIceCandidate(candidate); }));
      })
      .then(function() { return pc.createAnswer(); })
      .then(function(answer) { return pc.setLocalDescription(answer).then(function() { return answer; }); })
      .then(function(answer) { return api('POST', '/api/gige/preview/answer', { session_id: state.sessionId, sdp: answer.sdp }); })
      .catch(function(err) { showToast('Preview negotiation failed: ' + (err.message || err), 'err'); });
  });
  es.addEventListener('ice', function(ev) {
    var d = JSON.parse(ev.data);
    if (!d.candidate) return;
    var candidate = { candidate: d.candidate, sdpMLineIndex: d.mline || 0 };
    if (!state.remoteReady) state.remoteICE.push(candidate);
    else pc.addIceCandidate(candidate).catch(function(err) {
      showToast('Preview ICE failed: ' + (err.message || err), 'err');
    });
  });
  es.addEventListener('state', function(ev) {
    var d = JSON.parse(ev.data);
    if (d.state === 'failed') { showToast('Preview: ' + (d.reason || 'failed'), 'err'); stopGigEPreview(index); }
    else if (d.state === 'streaming' && hint) { hint.textContent = 'Live. Drag to draw the crop, then Apply to camera.'; }
  });
  es.onerror = function() { /* SSE closed; the session is torn down server-side on disconnect */ };
}

function startGigEFpsMeter(index, video, state) {
  var badge = document.getElementById('gigePreviewFps' + index);
  var frames = 0, started = performance.now();
  function frame(now) {
    frames++;
    var elapsed = now - started;
    if (elapsed >= 1000) {
      if (badge) badge.textContent = (frames * 1000 / elapsed).toFixed(1) + ' FPS';
      frames = 0; started = now;
    }
    state.fpsHandle = video.requestVideoFrameCallback(frame);
  }
  if (video.requestVideoFrameCallback) state.fpsHandle = video.requestVideoFrameCallback(frame);
  else if (badge) badge.textContent = 'FPS unavailable';
}

function stopGigEPreviewRTC(index) {
  var state = gigePreviewRTC[index];
  if (!state) return;
  delete gigePreviewRTC[index];
  if (state.es) { try { state.es.close(); } catch (e) {} }
  if (state.sessionId) api('POST', '/api/gige/preview/stop', { session_id: state.sessionId }).catch(function() {});
  if (state.pc) { try { state.pc.close(); } catch (e) {} }
  var video = document.getElementById('gigePreviewVideo' + index);
  if (video && state.fpsHandle && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(state.fpsHandle);
  if (video) video.srcObject = null;
}

function stopGigEPreview(index) {
  clearInterval(gigeAutoPollTimers[index]); delete gigeAutoPollTimers[index];
  stopGigEPreviewRTC(index);
  var container = document.getElementById('gigePreview' + index);
  if (container) container.style.display = 'none';
}

function toggleCameraSource() {
  var isGigE = document.getElementById('newCamSource').value === 'gige_mvs';
  document.getElementById('rtspSetup').style.display = isGigE ? 'none' : 'block';
  document.getElementById('gigeSetup').className = 'gige-setup' + (isGigE ? ' show' : '');
}

function scanGigE() {
  var button = document.getElementById('btnScanGigE');
  var result = document.getElementById('gigeScanResult');
  button.disabled = true; button.textContent = 'Scanning…'; result.textContent = 'Looking for cameras on every connected camera NIC…';
  api('GET', '/api/gige/discover', null).then(function(data) {
    gigeDevices = data.devices || [];
    var select = document.getElementById('newGigEDevice');
    select.innerHTML = '<option value="">Select a discovered camera</option>' + gigeDevices.map(function(d, i) { return '<option value="' + i + '">' + esc((d.model || 'GigE camera') + ' · ' + d.serial_number + ' · ' + d.device_ip) + '</option>'; }).join('');
    result.textContent = gigeDevices.length ? gigeDevices.length + ' camera' + (gigeDevices.length === 1 ? '' : 's') + ' found. Select one to add.' : 'No GigE camera found. Check PoE, cable, VLAN and camera NIC.';
  }).catch(function(e) { result.textContent = e.message || 'GigE scan failed'; }).finally(function() { button.disabled = false; button.textContent = 'Scan connected GigE cameras'; });
}

function commitPendingCamera(showEmptyError) {
  var key = document.getElementById('newCamKey').value.trim();
  var source = document.getElementById('newCamSource').value;
  var url = document.getElementById('newCamUrl').value.trim();

  // Both blank means there is no draft camera to commit. Save Settings may
  // call this even when the user only edited existing settings.
  if (!key && !url && source === 'rtsp') {
    if (showEmptyError) showToast('Enter a camera key and RTSP URL', 'err');
    return !showEmptyError;
  }
  if (!key) {
    showToast('Camera key is required', 'err');
    return false;
  }
  if (cfgCameras.some(function(c) { return c.key.trim().toLowerCase() === key.toLowerCase(); })) {
    showToast('Camera key "' + key + '" already exists', 'err');
    return false;
  }

  if (source === 'gige_mvs') {
    var selected = gigeDevices[Number(document.getElementById('newGigEDevice').value)];
    if (!selected) { showToast('Scan and select a GigE camera first', 'err'); return false; }
    cfgCameras.push({key:key, source_type:'gige_mvs', gige:{device_ip:selected.device_ip, serial_number:selected.serial_number, model:selected.model, nic_ip:selected.nic_ip, exposure_us:Number(document.getElementById('newExposure').value)||0, gain_db:Number(document.getElementById('newGain').value)||0, frame_rate:Number(document.getElementById('newFrameRate').value)||0, pixel_format:document.getElementById('newPixelFormat').value}});
  } else {
    if (!url) { showToast('RTSP URL is required', 'err'); return false; }
    cfgCameras.push({ key:key, source_type:'rtsp', rtsp_url:url });
  }
  document.getElementById('newCamKey').value = '';
  document.getElementById('newCamUrl').value = '';
  document.getElementById('newGigEDevice').value = '';
  renderCfgCameras();
  return true;
}

function addCam() {
  commitPendingCamera(true);
}

function removeCam(i) {
  cfgCameras.splice(i, 1);
  renderCfgCameras();
}

function saveSettings() {
  // Users naturally type a new camera and press Save Settings without first
  // pressing the smaller "+ Add" button. Commit that pending row here so it
  // is included in the request instead of silently disappearing on reload.
  if (!commitPendingCamera(false)) return;

  var btn = document.getElementById('btnSave');
  btn.disabled = true; btn.textContent = 'Saving...';
  var tokenInput = document.getElementById('cfgToken');
  var tokenToSave = tokenInput.dataset.masked === 'true' ? '' : tokenInput.value.trim();
  var body = currentSettingsBody();
  api('POST', '/api/config', body).then(function(r) {

    if (!tokenToSave) return r;
    return api('POST', '/api/token', {token: tokenToSave}).then(function(tokenResult) {
      tokenInput.value = '**************';
      tokenInput.dataset.masked = 'true';
      tokenInput.dataset.installed = 'true';
      document.getElementById('tokenState').textContent = '(installed)';
      return {message: tokenResult.message || r.message || 'Settings and token saved'};
    });
  }).then(function(r) {
    showToast(r.message || 'Saved', 'ok');
    document.getElementById('saveHint').textContent = 'Changes take effect on next heartbeat';
  }).catch(function(e) { showToast(e.message || 'Save failed', 'err'); })
  .finally(function() { btn.disabled = false; btn.textContent = 'Save Settings'; });
}

function currentSettingsBody() {
  return {
    server_url:             document.getElementById('cfgServer').value.trim(),
    project_key:            document.getElementById('cfgProject').value.trim(),
    edge_key:               document.getElementById('cfgEdgeKey').value.trim(),
    edge_name:              document.getElementById('cfgName').value.trim(),
    device_type:            document.getElementById('cfgDevice').value,
    heartbeat_interval_sec: parseInt(document.getElementById('cfgInterval').value) || 30,
    web_port:               '9090',
    cameras:                cfgCameras
  };
}

function clearMaskedToken(input) {
  if (input.dataset.masked === 'true') {
    input.value = '';
    input.dataset.masked = 'false';
  }
}

function restoreMaskedToken(input) {
  if (input.dataset.installed === 'true' && !input.value) {
    input.value = '**************';
    input.dataset.masked = 'true';
  }
}

function api(method, path, body) {
  var opts = { method: method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  return fetch(path, opts).then(function(r) {
    return r.json().then(function(data) {
      if (!r.ok) throw new Error(data.error || 'Request failed');
      return data;
    });
  });
}

function showToast(msg, type) {
  var t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast ' + type + ' show';
  clearTimeout(t._tid);
  t._tid = setTimeout(function() { t.className = 'toast'; }, 3000);
}

function timeAgo(date) {
  var d = (Date.now() - date.getTime()) / 1000;
  if (d < 10) return 'just now';
  if (d < 60) return Math.floor(d) + 's ago';
  if (d < 3600) return Math.floor(d / 60) + 'm ago';
  return Math.floor(d / 3600) + 'h ago';
}

function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
}
</script>
</body>
</html>`
