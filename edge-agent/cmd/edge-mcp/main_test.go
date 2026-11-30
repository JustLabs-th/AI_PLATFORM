package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

const testConfigJSON = `{
  "server_url": "https://gw.example",
  "edge_key": "edge-1",
  "heartbeat_interval_sec": 30,
  "has_api_token": true,
  "future_field": {"keep": "me"},
  "cameras": [
    {"key": "cam-a", "source_type": "rtsp", "rtsp_url": "rtsp://admin:s3cret@10.0.0.5:554/stream1?token=abc"},
    {"key": "cam-gige", "source_type": "gige_mvs", "gige": {"device_ip": "10.0.1.9", "serial_number": "SN1", "exposure_us": 5000}}
  ]
}`

type fakeAgent struct {
	mu        sync.Mutex
	saved     []map[string]any
	restarts  []string
	snapshots []string
	authOK    bool
	lastURL   string
}

func (f *fakeAgent) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		user, pass, ok := r.BasicAuth()
		f.authOK = ok && user == "edge" && pass == "pw"
		if !f.authOK {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		f.lastURL = r.URL.Path
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/config":
			io.WriteString(w, testConfigJSON)
		case r.Method == http.MethodPost && r.URL.Path == "/api/config":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			f.saved = append(f.saved, body)
			io.WriteString(w, `{"ok":"true"}`)
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/restart"):
			f.restarts = append(f.restarts, r.URL.Path)
			io.WriteString(w, `{"ok":"true"}`)
		case r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/snapshot"):
			f.snapshots = append(f.snapshots, r.URL.Path)
			w.Header().Set("Content-Type", "image/jpeg")
			w.Header().Set("X-Captured-At", "2026-11-30T09:00:00Z")
			w.Write([]byte{0xFF, 0xD8, 0xFF, 0xD9})
		case r.URL.Path == "/api/status":
			io.WriteString(w, `{"heartbeat_ok":true,"cameras":[]}`)
		default:
			http.NotFound(w, r)
		}
	})
}

func newTestServer(t *testing.T, password string) (*server, *fakeAgent) {
	t.Helper()
	fa := &fakeAgent{}
	ts := httptest.NewServer(fa.handler())
	t.Cleanup(ts.Close)
	env := map[string]string{"EDGE_MCP_URL": ts.URL, "EDGE_MCP_PASSWORD": password}
	api, err := newEdgeAPI(func(k string) string { return env[k] })
	if err != nil {
		t.Fatal(err)
	}
	return &server{api: api}, fa
}

func call(t *testing.T, s *server, name string, args string) toolResult {
	t.Helper()
	return s.callTool(context.Background(), name, json.RawMessage(args))
}

func resultText(r toolResult) string {
	var b strings.Builder
	for _, c := range r.Content {
		b.WriteString(c.Text)
	}
	return b.String()
}

func TestEdgeConfigNeverShowsCameraCredentials(t *testing.T) {
	s, _ := newTestServer(t, "pw")
	res := call(t, s, "edge_config", `{}`)
	if res.IsError {
		t.Fatal(resultText(res))
	}
	out := resultText(res)
	for _, leak := range []string{"s3cret", "admin", "token=abc", "stream1"} {
		if strings.Contains(out, leak) {
			t.Fatalf("edge_config leaked %q: %s", leak, out)
		}
	}
	if !strings.Contains(out, "10.0.0.5:554") {
		t.Fatalf("expected the camera host to stay visible: %s", out)
	}
}

func TestSetCameraDryRunDoesNotSave(t *testing.T) {
	s, fa := newTestServer(t, "pw")
	res := call(t, s, "set_camera", `{"key":"cam-new","rtsp_url":"rtsp://u:topsecret@10.0.0.7/live"}`)
	if res.IsError {
		t.Fatal(resultText(res))
	}
	if len(fa.saved) != 0 {
		t.Fatalf("dry run must not POST the config, saw %d saves", len(fa.saved))
	}
	if strings.Contains(resultText(res), "topsecret") {
		t.Fatalf("dry run echoed the password: %s", resultText(res))
	}
}

func TestSetCameraConfirmKeepsEverythingElse(t *testing.T) {
	s, fa := newTestServer(t, "pw")
	res := call(t, s, "set_camera", `{"key":"cam-new","rtsp_url":"rtsp://u:topsecret@10.0.0.7/live","confirm":true}`)
	if res.IsError {
		t.Fatal(resultText(res))
	}
	if strings.Contains(resultText(res), "topsecret") {
		t.Fatalf("result echoed the password: %s", resultText(res))
	}
	if len(fa.saved) != 1 {
		t.Fatalf("expected one save, got %d", len(fa.saved))
	}
	saved := fa.saved[0]
	if _, ok := saved["has_api_token"]; ok {
		t.Fatal("response-only field has_api_token must not be written back")
	}
	if saved["future_field"] == nil {
		t.Fatal("unknown config fields must be preserved")
	}
	cams := saved["cameras"].([]any)
	if len(cams) != 3 {
		t.Fatalf("expected 3 cameras (2 existing + new), got %d", len(cams))
	}
	gige := cams[1].(map[string]any)["gige"].(map[string]any)
	if gige["exposure_us"] != float64(5000) {
		t.Fatalf("the GigE camera's settings changed: %v", gige)
	}
}

func TestSetCameraReplacesByKeyCaseInsensitive(t *testing.T) {
	s, fa := newTestServer(t, "pw")
	call(t, s, "set_camera", `{"key":"CAM-A","rtsp_url":"rtsp://10.0.0.8/x","confirm":true}`)
	cams := fa.saved[0]["cameras"].([]any)
	if len(cams) != 2 {
		t.Fatalf("replacing must not add a duplicate, got %d cameras", len(cams))
	}
	if cams[0].(map[string]any)["rtsp_url"] != "rtsp://10.0.0.8/x" {
		t.Fatalf("camera was not replaced: %v", cams[0])
	}
}

func TestSetCameraRejectsBadInputAndGigE(t *testing.T) {
	s, fa := newTestServer(t, "pw")
	for _, args := range []string{
		`{"key":"","rtsp_url":"rtsp://h/x","confirm":true}`,
		`{"key":"a b","rtsp_url":"rtsp://h/x","confirm":true}`,
		`{"key":"c","rtsp_url":"http://h/x","confirm":true}`,
		`{"key":"c","rtsp_url":"rtsp:///x","confirm":true}`,
		`{"key":"cam-gige","rtsp_url":"rtsp://h/x","confirm":true}`,
	} {
		if res := call(t, s, "set_camera", args); !res.IsError {
			t.Fatalf("expected an error for %s, got %s", args, resultText(res))
		}
	}
	if len(fa.saved) != 0 {
		t.Fatalf("rejected calls must not save, saw %d", len(fa.saved))
	}
}

func TestWrongPasswordIsReportedWithoutLeakingIt(t *testing.T) {
	s, _ := newTestServer(t, "wrong-pw")
	res := call(t, s, "edge_status", `{}`)
	if !res.IsError || !strings.Contains(resultText(res), "credentials") {
		t.Fatalf("expected a credentials error, got %s", resultText(res))
	}
	if strings.Contains(resultText(res), "wrong-pw") {
		t.Fatal("the password appeared in the error")
	}
}

func TestRemoteURLRefusedUnlessAllowed(t *testing.T) {
	get := func(env map[string]string) func(string) string { return func(k string) string { return env[k] } }
	if _, err := newEdgeAPI(get(map[string]string{"EDGE_MCP_URL": "http://192.168.1.5:9090"})); err == nil {
		t.Fatal("a non-loopback URL must be refused by default")
	}
	if _, err := newEdgeAPI(get(map[string]string{"EDGE_MCP_URL": "http://192.168.1.5:9090", "EDGE_MCP_ALLOW_REMOTE": "1"})); err != nil {
		t.Fatalf("override should allow it: %v", err)
	}
	if _, err := newEdgeAPI(get(map[string]string{})); err != nil {
		t.Fatalf("default loopback URL should work: %v", err)
	}
}

func TestProtocolHandshakeAndErrors(t *testing.T) {
	s, _ := newTestServer(t, "pw")
	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"nope"}`,
		`not json`,
	}, "\n") + "\n"
	var out bytes.Buffer
	if err := s.serve(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 4 { // the notification gets no reply
		t.Fatalf("expected 4 replies, got %d: %s", len(lines), out.String())
	}
	if !strings.Contains(lines[0], `"protocolVersion":"2025-06-18"`) || !strings.Contains(lines[1], `"set_camera"`) {
		t.Fatalf("unexpected initialize/tools replies: %v", lines[:2])
	}
	if !strings.Contains(lines[2], "-32601") || !strings.Contains(lines[3], "-32700") {
		t.Fatalf("unexpected error replies: %v", lines[2:])
	}
}

func TestRestartDeploymentNeedsConfirmAndAValidID(t *testing.T) {
	s, fa := newTestServer(t, "pw")
	id := "11111111-2222-4333-8444-555555555555"

	if res := call(t, s, "restart_deployment", `{"deployment_id":"`+id+`"}`); res.IsError || len(fa.restarts) != 0 {
		t.Fatalf("without confirm nothing may be restarted: err=%v restarts=%v", res.IsError, fa.restarts)
	}
	for _, bad := range []string{``, `../config`, `abc/restart`, `x`} {
		if res := call(t, s, "restart_deployment", `{"deployment_id":"`+bad+`","confirm":true}`); !res.IsError {
			t.Fatalf("id %q must be rejected", bad)
		}
	}
	if len(fa.restarts) != 0 {
		t.Fatalf("rejected ids reached the agent: %v", fa.restarts)
	}
	if res := call(t, s, "restart_deployment", `{"deployment_id":"`+id+`","confirm":true}`); res.IsError {
		t.Fatal(resultText(res))
	}
	if len(fa.restarts) != 1 || fa.restarts[0] != "/api/deployments/"+id+"/restart" {
		t.Fatalf("unexpected restart calls: %v", fa.restarts)
	}
}

func TestSnapshotCameraReturnsAnImageAndValidatesTheKey(t *testing.T) {
	s, fa := newTestServer(t, "pw")
	res := call(t, s, "snapshot_camera", `{"camera_key":"cam-a"}`)
	if res.IsError || len(res.Content) != 2 || res.Content[1].Type != "image" || res.Content[1].MimeType != "image/jpeg" {
		t.Fatalf("unexpected result: %+v", res)
	}
	if !strings.Contains(res.Content[0].Text, "2026-11-30T09:00:00Z") {
		t.Fatalf("the capture time must be reported: %q", res.Content[0].Text)
	}
	if len(fa.snapshots) != 1 || fa.snapshots[0] != "/api/cameras/cam-a/snapshot" {
		t.Fatalf("unexpected agent calls: %v", fa.snapshots)
	}
	for _, bad := range []string{``, `../config`, `a/b`, `a b`, strings.Repeat("x", 65)} {
		if r := call(t, s, "snapshot_camera", `{"camera_key":"`+bad+`"}`); !r.IsError {
			t.Fatalf("camera key %q must be rejected", bad)
		}
	}
	if len(fa.snapshots) != 1 {
		t.Fatalf("rejected keys reached the agent: %v", fa.snapshots)
	}
}
