package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"
)

func StartWebServer(port string) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /", handleUI)
	mux.HandleFunc("GET /api/status", handleStatus)
	mux.HandleFunc("GET /api/config", handleGetConfig)
	mux.HandleFunc("POST /api/config", handleSaveConfig)
	mux.HandleFunc("POST /api/register", handleRegister)
	mux.HandleFunc("GET /api/datasets", handleListDatasets)
	mux.HandleFunc("POST /api/capture", handleCaptureImage)

	addr := ":" + port
	log.Printf("[web] UI available at http://localhost%s", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatalf("[web] %v", err)
	}
}

// ── API handlers ─────────────────────────────────────────────────────────────

func handleStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, gState.Snapshot())
}

func handleGetConfig(w http.ResponseWriter, r *http.Request) {
	cfg := gConfig.Load()
	writeJSON(w, cfg.FileConfig)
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
	saveToken(cfg.TokenFile, token)
	writeJSON(w, map[string]string{"ok": "true", "message": "Registered successfully"})
}

func handleListDatasets(w http.ResponseWriter, r *http.Request) {
	cfg := gConfig.Load()
	if cfg.APIToken == "" || cfg.ServerURL == "" {
		writeError(w, "device is not registered or server url is not set", http.StatusPreconditionFailed)
		return
	}
	client := NewClient(cfg.ServerURL)
	datasets, err := client.ListDatasets(cfg)
	if err != nil {
		writeError(w, "failed to fetch datasets: "+err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, map[string]any{"data": datasets})
}

func handleCaptureImage(w http.ResponseWriter, r *http.Request) {
	cfg := gConfig.Load()
	if cfg.APIToken == "" || cfg.ServerURL == "" {
		writeError(w, "device is not registered", http.StatusPreconditionFailed)
		return
	}

	cameraKey := r.URL.Query().Get("camera_key")
	datasetID := r.URL.Query().Get("dataset_id")
	if cameraKey == "" || datasetID == "" {
		writeError(w, "camera_key and dataset_id query params are required", http.StatusBadRequest)
		return
	}

	// Resolve camera RTSP URL from config
	var rtspURL string
	for _, cam := range cfg.Cameras {
		if cam.Key == cameraKey {
			rtspURL = cam.RtspURL
			break
		}
	}
	if rtspURL == "" {
		writeError(w, "camera not found in config", http.StatusNotFound)
		return
	}

	// Grab a frame from the RTSP stream via ffmpeg (shared with the remote
	// capture long-poll loop in capture_poll.go).
	log.Printf("[web] capturing frame from camera %s...", cameraKey)
	imgBytes, err := CaptureFrame(rtspURL, cameraKey)
	if err != nil {
		log.Printf("[web] capture failed for camera %s: %v", cameraKey, err)
		writeError(w, err.Error(), http.StatusInternalServerError)
		return
	}

	// Upload to server
	filename := fmt.Sprintf("capture_%s_%d.jpg", cameraKey, time.Now().Unix())
	client := NewClient(cfg.ServerURL)
	result, err := client.UploadImage(cfg, datasetID, filename, imgBytes)
	if err != nil {
		writeError(w, "upload failed: "+err.Error(), http.StatusBadGateway)
		return
	}

	writeJSON(w, map[string]any{"ok": true, "data": result})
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
main{max-width:720px;margin:0 auto;padding:20px 16px;display:flex;flex-direction:column;gap:16px}
.card{background:#fff;border:1px solid #E6E6E6;border-radius:14px;overflow:hidden}
.card-header{padding:14px 18px;border-bottom:1px solid #F0F0EE;display:flex;justify-content:space-between;align-items:center}
.card-header h2{font-size:13px;font-weight:700}
.card-body{padding:18px}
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
.form-group{margin-bottom:14px}
.form-group:last-child{margin-bottom:0}
label{display:block;font-size:11px;font-weight:700;color:#696969;text-transform:uppercase;letter-spacing:.5px;margin-bottom:5px}
input,select{width:100%;height:38px;padding:0 12px;border:1px solid #E6E6E6;border-radius:8px;font-size:13px;color:#1A1A1A;background:#fff;outline:none;transition:border .15s}
input:focus,select:focus{border-color:#1A1A1A}
.add-cam{display:grid;grid-template-columns:120px 1fr auto;gap:8px;align-items:end;margin-top:10px}
.add-cam input{height:36px}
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

  <!-- Cameras live status -->
  <div class="card">
    <div class="card-header">
      <h2>Cameras (live)</h2>
      <span id="camCount" style="font-size:11px;color:#696969"></span>
    </div>
    <div class="card-body">
      <div style="margin-bottom:14px;display:flex;gap:12px;align-items:center;background:#F7F7F5;padding:10px 14px;border-radius:10px">
        <label style="margin-bottom:0;font-size:11px;font-weight:700;color:#696969;text-transform:uppercase;letter-spacing:.5px;white-space:nowrap">Target Dataset:</label>
        <select id="captureDataset" style="height:32px;font-size:12px;margin-bottom:0;flex:1">
          <option value="">Loading datasets...</option>
        </select>
      </div>
      <div id="camList" class="cam-list">
        <div style="text-align:center;padding:20px;color:#aaa;font-size:13px">Waiting for first heartbeat&#x2026;</div>
      </div>
    </div>
  </div>

  <!-- Settings -->
  <div class="card">
    <div class="card-header"><h2>Settings</h2></div>
    <div class="card-body">
      <div class="form-group">
        <label>Edge Name</label>
        <input id="cfgName" type="text" placeholder="Line A Camera Node">
      </div>
      <div class="form-group">
        <label>Edge Key</label>
        <input id="cfgEdgeKey" type="text" placeholder="edge-curing-01">
      </div>
      <div class="form-group">
        <label>Server URL</label>
        <input id="cfgServer" type="text" placeholder="http://192.168.89.10:8084">
      </div>
      <div class="form-group">
        <label>Project Key</label>
        <input id="cfgProject" type="text" placeholder="curing-line-a">
      </div>
      <div class="form-group">
        <label>Device Type</label>
        <select id="cfgDevice">
          <option value="computer_runtime">computer_runtime (PC / Raspberry Pi)</option>
          <option value="mobile">mobile (Android / iOS)</option>
        </select>
      </div>
      <div class="form-group">
        <label>Heartbeat Interval (seconds)</label>
        <input id="cfgInterval" type="number" min="5" max="300" placeholder="30">
      </div>

      <!-- Camera config -->
      <div class="form-group" style="margin-top:20px">
        <label>Camera List</label>
        <div id="cfgCamList" style="display:flex;flex-direction:column;gap:6px;margin-bottom:8px"></div>
        <div class="add-cam">
          <input id="newCamKey" type="text" placeholder="cam-key">
          <input id="newCamUrl" type="text" placeholder="rtsp://192.168.1.10:554/stream">
          <button class="btn btn-outline btn-sm" onclick="addCam()">+ Add</button>
        </div>
      </div>

      <div class="actions">
        <button class="btn btn-primary" onclick="saveSettings()" id="btnSave">Save Settings</button>
        <button class="btn btn-outline" onclick="loadConfig()">Reset</button>
        <button class="btn btn-danger btn-sm" onclick="doRegister()" id="btnReg" style="margin-left:auto">Register with Server</button>
      </div>
      <p class="section-hint" id="saveHint"></p>
    </div>
  </div>
</main>

<div id="toast" class="toast"></div>

<script>
var cfgCameras = [];

(function() {
  loadStatus();
  loadConfig();
  loadDatasets();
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
  document.getElementById('camCount').textContent = cams.length + ' cameras';

  var errBox = document.getElementById('errBox');
  if (s.last_error) {
    errBox.textContent = s.last_error;
    errBox.style.display = 'block';
  } else {
    errBox.style.display = 'none';
  }

  var list = document.getElementById('camList');
  if (cams.length === 0) {
    list.innerHTML = '<div style="text-align:center;padding:20px;color:#aaa;font-size:13px">Waiting for first heartbeat...</div>';
    return;
  }
  list.innerHTML = cams.map(function(c) {
    var st = c.status || 'unknown';
    return '<div class="cam-row">' +
      '<div class="cam-dot ' + st + '"></div>' +
      '<div class="cam-info">' +
        '<div class="cam-key">' + esc(c.camera_key) + '</div>' +
        '<div class="cam-url">' + esc(c.rtsp_url) + '</div>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:12px">' +
        '<div class="cam-status ' + st + '">' + st + '</div>' +
        '<button class="btn btn-primary btn-sm" onclick="captureCam(\'' + esc(c.camera_key) + '\', this)" style="height:28px;padding:0 12px;font-size:11px">📷 Capture</button>' +
      '</div>' +
    '</div>';
  }).join('');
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
    cfgCameras = (c.cameras || []).map(function(cam) { return {key: cam.key, rtsp_url: cam.rtsp_url}; });
    renderCfgCameras();
  }).catch(function() { showToast('Failed to load config', 'err'); });
}

function renderCfgCameras() {
  var list = document.getElementById('cfgCamList');
  if (cfgCameras.length === 0) {
    list.innerHTML = '<div style="font-size:12px;color:#aaa;padding:4px 0">No cameras added yet</div>';
    return;
  }
  list.innerHTML = cfgCameras.map(function(c, i) {
    return '<div style="display:grid;grid-template-columns:120px 1fr auto;gap:8px;align-items:center">' +
      '<input type="text" value="' + esc(c.key) + '" style="height:34px;font-size:12px;font-family:monospace" oninput="cfgCameras[' + i + '].key=this.value">' +
      '<input type="text" value="' + esc(c.rtsp_url) + '" style="height:34px;font-size:12px;font-family:monospace" oninput="cfgCameras[' + i + '].rtsp_url=this.value">' +
      '<button class="remove" onclick="removeCam(' + i + ')" title="Remove">&#x2715;</button>' +
    '</div>';
  }).join('');
}

function commitPendingCamera(showEmptyError) {
  var key = document.getElementById('newCamKey').value.trim();
  var url = document.getElementById('newCamUrl').value.trim();

  // Both blank means there is no draft camera to commit. Save Settings may
  // call this even when the user only edited existing settings.
  if (!key && !url) {
    if (showEmptyError) showToast('Enter camera key and RTSP URL', 'err');
    return !showEmptyError;
  }
  if (!key || !url) {
    showToast('Camera key and RTSP URL are both required', 'err');
    return false;
  }
  if (cfgCameras.some(function(c) { return c.key.trim().toLowerCase() === key.toLowerCase(); })) {
    showToast('Camera key "' + key + '" already exists', 'err');
    return false;
  }

  cfgCameras.push({ key: key, rtsp_url: url });
  document.getElementById('newCamKey').value = '';
  document.getElementById('newCamUrl').value = '';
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
  var body = {
    server_url:             document.getElementById('cfgServer').value.trim(),
    project_key:            document.getElementById('cfgProject').value.trim(),
    edge_key:               document.getElementById('cfgEdgeKey').value.trim(),
    edge_name:              document.getElementById('cfgName').value.trim(),
    device_type:            document.getElementById('cfgDevice').value,
    heartbeat_interval_sec: parseInt(document.getElementById('cfgInterval').value) || 30,
    web_port:               '9090',
    cameras:                cfgCameras
  };
  api('POST', '/api/config', body).then(function(r) {
    showToast(r.message || 'Saved', 'ok');
    document.getElementById('saveHint').textContent = 'Changes take effect on next heartbeat';
  }).catch(function(e) { showToast(e.message || 'Save failed', 'err'); })
  .finally(function() { btn.disabled = false; btn.textContent = 'Save Settings'; });
}

function doRegister() {
  if (!confirm('Register this edge device with the server?')) return;
  var btn = document.getElementById('btnReg');
  btn.disabled = true; btn.textContent = 'Registering...';
  api('POST', '/api/register', null).then(function(r) {
    showToast(r.message || 'Registered', 'ok');
    document.getElementById('regBadge').textContent = 'Registered';
    document.getElementById('regBadge').className = 'registered-badge';
    loadDatasets();
  }).catch(function(e) { showToast(e.message || 'Registration failed', 'err'); })
  .finally(function() { btn.disabled = false; btn.textContent = 'Register with Server'; });
}

function loadDatasets() {
  api('GET', '/api/datasets', null).then(function(res) {
    var datasets = res.data || [];
    var sel = document.getElementById('captureDataset');
    if (datasets.length === 0) {
      sel.innerHTML = '<option value="">No datasets found in project</option>';
      return;
    }
    sel.innerHTML = datasets.map(function(d) {
      return '<option value="' + esc(d.id) + '">' + esc(d.name) + ' (' + esc(d.id.substring(0,8)) + ')</option>';
    }).join('');
  }).catch(function() {
    document.getElementById('captureDataset').innerHTML = '<option value="">Failed to load datasets (Not registered?)</option>';
  });
}

function captureCam(cameraKey, btn) {
  var datasetID = document.getElementById('captureDataset').value;
  if (!datasetID) {
    showToast('Select a dataset first', 'err');
    return;
  }
  var oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Capturing...';
  api('POST', '/api/capture?camera_key=' + encodeURIComponent(cameraKey) + '&dataset_id=' + encodeURIComponent(datasetID), null)
    .then(function(res) {
      showToast('Image captured and uploaded successfully!', 'ok');
    })
    .catch(function(err) {
      showToast('Capture failed: ' + err.message, 'err');
    })
    .finally(function() {
      btn.disabled = false;
      btn.textContent = oldText;
    });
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
