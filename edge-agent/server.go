package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"net/url"
	"path"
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
		if isPublicMonitorPath(r.URL) {
			next.ServeHTTP(w, r)
			return
		}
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

// isPublicMonitorPath lists the operator monitor, which needs no login (user
// decision 2026-09-29): the live view and the Edge display, with their own
// APIs only. They expose video, camera/deployment keys and this Edge's recent
// Events (payloads only where the Workflow retains them), never credentials
// or configuration, and cannot change anything on the device. Every other
// route stays behind auth.
func isPublicMonitorPath(u *url.URL) bool {
	// Only plain, already-clean paths qualify: "/api/live/%2e%2e/config" or
	// "/api/live/../config" would otherwise pass the prefix check and then be
	// routed by the mux to a protected handler (it matched GET / in a test).
	p := u.Path
	if u.RawPath != "" || path.Clean(p) != p {
		return false
	}
	return p == "/live" || p == "/display" ||
		strings.HasPrefix(p, "/api/live/") || strings.HasPrefix(p, "/api/display/")
}

func StartWebServer(port string) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /", handleUI)
	mux.HandleFunc("GET /api/status", handleStatus)
	mux.HandleFunc("GET /api/config", handleGetConfig)
	mux.HandleFunc("GET /api/gige/discover", handleDiscoverGigE)
	mux.HandleFunc("POST /api/config", handleSaveConfig)
	mux.HandleFunc("POST /api/token", handleSaveToken)
	mux.HandleFunc("POST /api/register", handleRegister)
	mux.HandleFunc("POST /api/deployments/{id}/restart", handleRestartDeployment)
	mux.HandleFunc("POST /api/http-test", handleHTTPTest)
	mux.HandleFunc("GET /api/cameras/{key}/snapshot", handleCameraSnapshot)
	registerLocalLiveRoutes(mux)
	registerLocalDisplayRoutes(mux)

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

func handleSaveConfig(w http.ResponseWriter, r *http.Request) {
	var fc FileConfig
	if err := json.NewDecoder(r.Body).Decode(&fc); err != nil {
		writeError(w, "invalid JSON: "+err.Error(), http.StatusBadRequest)
		return
	}
	// Project assignment is owned by the central Edge Registry and never
	// settable here. The platform gateway is fixed. Edge key/name identify
	// this device to the Registry — the Registry entry must be created with
	// the same key before heartbeats sent under it will authenticate.
	current := gConfig.Load().FileConfig
	fc.ProjectKey = current.ProjectKey
	fc.EdgeKey = strings.TrimSpace(fc.EdgeKey)
	if fc.EdgeKey == "" {
		fc.EdgeKey = current.EdgeKey
	}
	fc.EdgeName = strings.TrimSpace(fc.EdgeName)
	if fc.EdgeName == "" {
		fc.EdgeName = current.EdgeName
	}
	if fc.EdgeName == "" {
		fc.EdgeName = fc.EdgeKey
	}
	fc.DeviceType = current.DeviceType
	fc.ServerURL = fixedServerURL
	if fc.EdgeKey == "" {
		writeError(w, "edge_key is required", http.StatusBadRequest)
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
  <a href="/display" style="color:#fff;font-size:13px;margin-right:12px">&#x25A6; Display</a>
  <a href="/live" style="color:#fff;font-size:13px;margin-right:12px">&#x25B6; Live view</a>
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
        <div class="section-title">Connection</div>
        <p class="section-copy">Backend address and heartbeat behaviour for this Edge.</p>
        <div class="form-grid">
          <div class="form-group span-2">
            <label for="cfgServer">Server URL</label>
            <input id="cfgServer" type="text" readonly disabled>
            <span class="field-hint">Fixed platform gateway — not editable here.</span>
          </div>
          <div class="form-group span-2">
            <label for="cfgEdgeKey">Edge Key</label>
            <input id="cfgEdgeKey" type="text" placeholder="Must match the key set for this device in the Edge Registry" autocomplete="off" spellcheck="false">
            <span class="field-hint">Identifies this device to the Registry. Create the Edge with this same key there first.</span>
          </div>
          <div class="form-group">
            <label for="cfgInterval">Heartbeat Interval (seconds)</label>
            <input id="cfgInterval" type="number" min="5" max="300" placeholder="30">
          </div>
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

      <div class="settings-section" style="margin-top:20px">
        <div class="section-title">API Token</div>
        <p class="section-copy">Device credential provisioned from the Edge Registry. Stored locally and never displayed again.</p>
        <div class="form-group">
          <label for="cfgToken">API Token <span id="tokenState" class="section-hint"></span></label>
          <div class="token-row">
            <input id="cfgToken" type="password" autocomplete="new-password" spellcheck="false" placeholder="Paste the token shown when the Edge was created" onfocus="clearMaskedToken(this)" onblur="restoreMaskedToken(this)">
          </div>
          <span class="field-hint">Paste a newly provisioned token here only when installing or rotating it.</span>
        </div>
      </div>

      <div class="actions">
        <button class="btn btn-primary" onclick="saveSettings()" id="btnSave">Save Settings</button>
        <button class="btn btn-outline" onclick="loadConfig()">Reset</button>
      </div>
      <p class="section-hint" id="saveHint"></p>
    </div>
  </div>

  <!-- HTTP connection test -->
  <div class="card">
    <div class="card-header"><h2>Test HTTP connection</h2></div>
    <div class="card-body">
      <p class="section-copy">Checks that this Edge can reach an API your Workflow will call, before any camera or Workflow is set up. The request is sent from this device; nothing you type here is saved or logged, and the reply is not shown, only whether it arrived.</p>
      <div class="form-grid">
        <div class="form-group span-2">
          <label for="httpTestUrl">URL</label>
          <input id="httpTestUrl" type="text" placeholder="https://api.example.com/signal" autocomplete="off" spellcheck="false">
        </div>
        <div class="form-group">
          <label for="httpTestMethod">Method</label>
          <select id="httpTestMethod" onchange="httpTestMethodChanged()"><option value="GET">GET</option><option value="HEAD">HEAD</option><option value="POST">POST</option></select>
        </div>
        <div class="form-group">
          <label for="httpTestHeaderName">Header name (optional)</label>
          <input id="httpTestHeaderName" type="text" placeholder="Authorization or X-API-Key" autocomplete="off" spellcheck="false">
        </div>
        <div class="form-group span-2">
          <label for="httpTestHeaderValue">Header value (optional)</label>
          <input id="httpTestHeaderValue" type="password" autocomplete="new-password" spellcheck="false" placeholder="Bearer ... or the API key">
        </div>
        <div class="form-group span-2" id="httpTestBodyRow" style="display:none">
          <label for="httpTestBody">JSON body (POST)</label>
          <textarea id="httpTestBody" rows="3" spellcheck="false" placeholder='{"value": 1}' style="width:100%;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;padding:8px;border:1px solid #E6E6E6;border-radius:8px"></textarea>
          <span class="field-hint">POST sends this to the real endpoint, so use a test URL if it triggers anything.</span>
        </div>
      </div>
      <div class="actions">
        <button class="btn btn-primary" type="button" id="btnHttpTest" onclick="runHttpTest()">Test connection</button>
      </div>
      <div id="httpTestResult" style="display:none;margin-top:14px;padding:10px 14px;border-radius:10px;font-size:12px;line-height:1.5"></div>
    </div>
  </div>
</main>

<div id="toast" class="toast"></div>

<script>
var cfgCameras = [];
var gigeDevices = [];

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
    document.getElementById('cfgServer').value   = c.server_url || '';
    document.getElementById('cfgEdgeKey').value  = c.edge_key || '';
    document.getElementById('cfgInterval').value = c.heartbeat_interval_sec || 30;
    document.getElementById('hdrEdgeKey').textContent = c.edge_key || '';
    // The token itself is never sent to the browser. Stars only communicate
    // that a token exists and must never be submitted as a replacement token.
    var tokenInput = document.getElementById('cfgToken');
    tokenInput.value = c.has_api_token ? '**************' : '';
    tokenInput.dataset.masked = c.has_api_token ? 'true' : 'false';
    tokenInput.dataset.installed = c.has_api_token ? 'true' : 'false';
    document.getElementById('tokenState').textContent = c.has_api_token ? '(installed)' : '(not set)';
    cfgCameras = (c.cameras || []).map(function(cam) {
      cam.source_type = cam.source_type || 'rtsp';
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
    // Image settings (exposure/gain/frame rate/pixel format/crop/flip/live
    // preview) are configured directly on the camera via the MVS GUI, not
    // here — this Edge only needs the identity to bind the tee source.
    var controls = gige ? '<p class="field-hint">Configure exposure, gain, frame rate, crop and flip directly on the camera using the MVS GUI.</p>' : '<details><summary>RTSP settings</summary><div class="form-group" style="margin-top:12px"><label>RTSP URL</label><input type="text" value="' + esc(c.rtsp_url || '') + '" oninput="cfgCameras[' + i + '].rtsp_url=this.value"></div></details>';
    return '<div class="camera-card"><div class="camera-card-top"><span class="source-pill ' + (gige ? 'gige' : '') + '">' + (gige ? 'GigE / MVS' : 'RTSP') + '</span><input aria-label="Camera key" type="text" value="' + esc(c.key) + '" style="height:32px;font-family:monospace;font-size:12px;max-width:260px" oninput="cfgCameras[' + i + '].key=this.value"><button class="remove" onclick="removeCam(' + i + ')" title="Remove camera">&#x2715;</button></div><div class="camera-meta">' + esc(meta) + '</div>' + controls + '</div>';
  }).join('');
}

function sel(value, option) { return value === option ? 'selected' : ''; }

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
    edge_key:               document.getElementById('cfgEdgeKey').value.trim(),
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

function httpTestMethodChanged() {
  document.getElementById('httpTestBodyRow').style.display =
    document.getElementById('httpTestMethod').value === 'POST' ? '' : 'none';
}

function runHttpTest() {
  var box = document.getElementById('httpTestResult');
  var btn = document.getElementById('btnHttpTest');
  var method = document.getElementById('httpTestMethod').value;
  var payload = {
    url: document.getElementById('httpTestUrl').value,
    method: method,
    header_name: document.getElementById('httpTestHeaderName').value,
    header_value: document.getElementById('httpTestHeaderValue').value,
    body: method === 'POST' ? document.getElementById('httpTestBody').value : ''
  };
  function show(kind, text) {
    box.style.display = 'block';
    box.style.background = kind === 'ok' ? '#E6F4EF' : (kind === 'warn' ? '#FFF6DB' : '#FDF0EC');
    box.style.border = '1px solid ' + (kind === 'ok' ? '#BFE7D8' : (kind === 'warn' ? '#F0DC9A' : 'rgba(204,65,23,.2)'));
    box.style.color = kind === 'ok' ? '#007A5A' : (kind === 'warn' ? '#7A5A00' : '#CC4117');
    box.textContent = text;
  }
  btn.disabled = true;
  show('warn', 'Testing…');
  api('POST', '/api/http-test', payload).then(function(r) {
    var head = r.reachable ? ('HTTP ' + r.status) : 'Failed';
    var text = head + ' · ' + r.duration_ms + ' ms — ' + r.message;
    show(r.ok ? 'ok' : (r.reachable ? 'warn' : 'err'), text);
  }).catch(function(e) {
    show('err', e.message);
  }).then(function() { btn.disabled = false; });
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
