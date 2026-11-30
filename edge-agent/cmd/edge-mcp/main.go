// edge-mcp is a Model Context Protocol server (stdio) for the Edge Agent.
//
// It is a thin client of the agent's local API on 127.0.0.1:9090 and so inherits that API's
// Basic Auth boundary: it holds no device token, registration secret or camera password of
// its own, and it never prints camera URLs with credentials. An MCP client (for example the
// Ant harness) starts it as a child process:
//
//	{"mcp_servers": {"edge": {"command": "/opt/edge-mcp/edge-mcp",
//	                          "env": {"EDGE_MCP_PASSWORD": "..."}}}}
//
// Environment: EDGE_MCP_URL (default http://127.0.0.1:9090, loopback only unless
// EDGE_MCP_ALLOW_REMOTE=1), EDGE_MCP_USER (default "edge"), EDGE_MCP_PASSWORD (the agent's
// WEB_PASSWORD; required for protected endpoints).
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
)

const (
	serverName      = "edge-mcp"
	serverVersion   = "0.1.0"
	protocolVersion = "2025-06-18"
	maxResultBytes  = 20 << 10
	maxLineBytes    = 1 << 20
)

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type toolDef struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
	Annotations map[string]any `json:"annotations,omitempty"`
}

type toolContent struct {
	Type     string `json:"type"`
	Text     string `json:"text,omitempty"`
	Data     string `json:"data,omitempty"`
	MimeType string `json:"mimeType,omitempty"`
}

type toolResult struct {
	Content []toolContent `json:"content"`
	IsError bool          `json:"isError,omitempty"`
}

// edgeAPI is the agent's local HTTP API.
type edgeAPI struct {
	base     string
	user     string
	password string
	http     *http.Client
}

func newEdgeAPI(getenv func(string) string) (*edgeAPI, error) {
	base := strings.TrimRight(valueOr(getenv("EDGE_MCP_URL"), "http://127.0.0.1:9090"), "/")
	u, err := url.Parse(base)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, errors.New("EDGE_MCP_URL must be an http(s) URL")
	}
	if getenv("EDGE_MCP_ALLOW_REMOTE") != "1" && !isLoopback(u.Hostname()) {
		// Basic Auth credentials are sent on every call; do not send them off the device.
		return nil, errors.New("EDGE_MCP_URL must be a loopback address (set EDGE_MCP_ALLOW_REMOTE=1 to override)")
	}
	return &edgeAPI{
		base:     base,
		user:     valueOr(getenv("EDGE_MCP_USER"), "edge"),
		password: getenv("EDGE_MCP_PASSWORD"),
		http:     &http.Client{Timeout: 25 * time.Second},
	}, nil
}

func isLoopback(host string) bool {
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func valueOr(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return v
}

func (a *edgeAPI) do(ctx context.Context, method, path string, body any) ([]byte, error) {
	data, _, err := a.doFull(ctx, method, path, body)
	return data, err
}

// doFull is do plus the response headers, for callers that need them (the snapshot time).
func (a *edgeAPI) doFull(ctx context.Context, method, path string, body any) ([]byte, http.Header, error) {
	var rd io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, nil, err
		}
		rd = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, a.base+path, rd)
	if err != nil {
		return nil, nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if a.password != "" {
		req.SetBasicAuth(a.user, a.password)
	}
	resp, err := a.http.Do(req)
	if err != nil {
		return nil, nil, fmt.Errorf("edge agent unreachable: %w", scrubURLError(err))
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, nil, err
	}
	switch {
	case resp.StatusCode == http.StatusUnauthorized:
		return nil, nil, errors.New("edge agent rejected the credentials (check EDGE_MCP_USER / EDGE_MCP_PASSWORD)")
	case resp.StatusCode == http.StatusServiceUnavailable && bytes.Contains(data, []byte("WEB_PASSWORD")):
		return nil, nil, errors.New("edge agent web API is locked: WEB_PASSWORD is not set on the device")
	case resp.StatusCode >= 400:
		return nil, nil, fmt.Errorf("edge agent returned %d: %s", resp.StatusCode, truncate(string(data), 300))
	}
	return data, resp.Header, nil
}

func scrubURLError(err error) error {
	var ue *url.Error
	if errors.As(err, &ue) {
		return ue.Err
	}
	return err
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}

// redactRTSP keeps only scheme and host:port. Userinfo, path and query can all carry
// credentials or tokens.
func redactRTSP(raw string) map[string]any {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" {
		return map[string]any{"valid": false}
	}
	return map[string]any{
		"valid":           true,
		"scheme":          u.Scheme,
		"host":            u.Host,
		"has_credentials": u.User != nil || strings.Contains(u.RawQuery, "="),
	}
}

// redactConfig returns the agent config with every camera URL reduced to redactRTSP.
func redactConfig(cfg map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range cfg {
		out[k] = v
	}
	cams, _ := cfg["cameras"].([]any)
	red := make([]any, 0, len(cams))
	for _, c := range cams {
		cm, ok := c.(map[string]any)
		if !ok {
			continue
		}
		cp := map[string]any{}
		for k, v := range cm {
			if k == "rtsp_url" {
				s, _ := v.(string)
				cp["rtsp"] = redactRTSP(s)
				continue
			}
			cp[k] = v
		}
		red = append(red, cp)
	}
	out["cameras"] = red
	return out
}

func tools() []toolDef {
	obj := func(props map[string]any, required ...string) map[string]any {
		s := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
		if len(required) > 0 {
			s["required"] = required
		}
		return s
	}
	readOnly := map[string]any{"readOnlyHint": true}
	return []toolDef{
		{Name: "edge_status", Description: "Heartbeat state, cameras, Event delivery spool and deployments of this Edge.", InputSchema: obj(map[string]any{}), Annotations: readOnly},
		{Name: "edge_config", Description: "This Edge's configuration. Camera URLs are reduced to scheme and host; credentials are never shown.", InputSchema: obj(map[string]any{}), Annotations: readOnly},
		{Name: "live_cameras", Description: "Configured cameras with their live ingest state, fps and the deployments using them.", InputSchema: obj(map[string]any{}), Annotations: readOnly},
		{Name: "discover_gige", Description: "Broadcast discovery of GigE (MVS) cameras on the Edge network. Takes up to 20 seconds.", InputSchema: obj(map[string]any{}), Annotations: readOnly},
		{
			Name: "set_camera",
			Description: "Add an RTSP camera or replace the RTSP URL of an existing camera key in this Edge's config. " +
				"Without confirm=true it only validates and describes the change. The change is saved to the config file and " +
				"takes effect on the agent's next heartbeat; it does not restart deployments. The URL is never echoed back.",
			InputSchema: obj(map[string]any{
				"key":      map[string]any{"type": "string", "description": "Camera key used by Workflows, e.g. camera-1"},
				"rtsp_url": map[string]any{"type": "string", "description": "rtsp:// or rtsps:// URL"},
				"confirm":  map[string]any{"type": "boolean", "description": "Set true to save. Default false (dry run)."},
			}, "key", "rtsp_url"),
		},
		{
			Name: "snapshot_camera",
			Description: "A JPEG of one RTSP camera, decoded from the Edge's rolling evidence buffer. The picture is a few seconds old " +
				"(its capture time is returned) and is refused if the buffer is stale; GigE cameras have no buffer. One snapshot at a time.",
			InputSchema: obj(map[string]any{
				"camera_key": map[string]any{"type": "string", "description": "Camera key from edge_config or live_cameras"},
			}, "camera_key"),
			Annotations: readOnly,
		},
		{
			Name: "restart_deployment",
			Description: "Restart one running deployment on this Edge (the process is relaunched within a few seconds; cameras and " +
				"Event delivery for that deployment pause briefly). Only a deployment in the running state can be restarted. " +
				"Without confirm=true it does nothing.",
			InputSchema: obj(map[string]any{
				"deployment_id": map[string]any{"type": "string", "description": "Deployment id from edge_status"},
				"confirm":       map[string]any{"type": "boolean", "description": "Set true to restart. Default false (no action)."},
			}, "deployment_id"),
		},
	}
}

var cameraKeyPattern = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,64}$`)

var deploymentIDPattern = regexp.MustCompile(`^[0-9a-fA-F-]{8,64}$`)

type server struct {
	api *edgeAPI
}

func (s *server) callTool(ctx context.Context, name string, args json.RawMessage) toolResult {
	text := func(v any) toolResult {
		raw, err := json.MarshalIndent(v, "", "  ")
		if err != nil {
			return errResult(err.Error())
		}
		return toolResult{Content: []toolContent{{Type: "text", Text: truncate(string(raw), maxResultBytes)}}}
	}
	getJSON := func(path string) (any, error) {
		data, err := s.api.do(ctx, http.MethodGet, path, nil)
		if err != nil {
			return nil, err
		}
		var v any
		if err := json.Unmarshal(data, &v); err != nil {
			return nil, errors.New("edge agent returned invalid JSON")
		}
		return v, nil
	}
	switch name {
	case "edge_status":
		v, err := getJSON("/api/status")
		if err != nil {
			return errResult(err.Error())
		}
		return text(v)
	case "live_cameras":
		v, err := getJSON("/api/live/cameras")
		if err != nil {
			return errResult(err.Error())
		}
		return text(v)
	case "discover_gige":
		v, err := getJSON("/api/gige/discover")
		if err != nil {
			return errResult(err.Error())
		}
		return text(v)
	case "edge_config":
		v, err := getJSON("/api/config")
		if err != nil {
			return errResult(err.Error())
		}
		cfg, _ := v.(map[string]any)
		return text(redactConfig(cfg))
	case "set_camera":
		return s.setCamera(ctx, args)
	case "restart_deployment":
		return s.restartDeployment(ctx, args)
	case "snapshot_camera":
		return s.snapshotCamera(ctx, args)
	}
	return errResult("unknown tool: " + name)
}

func errResult(msg string) toolResult {
	return toolResult{Content: []toolContent{{Type: "text", Text: msg}}, IsError: true}
}

func (s *server) setCamera(ctx context.Context, raw json.RawMessage) toolResult {
	var args struct {
		Key     string `json:"key"`
		RtspURL string `json:"rtsp_url"`
		Confirm bool   `json:"confirm"`
	}
	if err := json.Unmarshal(raw, &args); err != nil {
		return errResult("invalid arguments")
	}
	key := strings.TrimSpace(args.Key)
	if key == "" || strings.ContainsAny(key, " \t\r\n/\\") || len(key) > 64 {
		return errResult("key must be 1-64 characters without spaces or slashes")
	}
	u, err := url.Parse(strings.TrimSpace(args.RtspURL))
	if err != nil || (u.Scheme != "rtsp" && u.Scheme != "rtsps") || u.Host == "" {
		return errResult("rtsp_url must be an rtsp:// or rtsps:// URL with a host")
	}

	data, err := s.api.do(ctx, http.MethodGet, "/api/config", nil)
	if err != nil {
		return errResult(err.Error())
	}
	// Edit the config as generic JSON so every field this tool does not know about
	// (GigE settings of other cameras, future fields) is written back untouched.
	var cfg map[string]any
	if err := json.Unmarshal(data, &cfg); err != nil {
		return errResult("edge agent returned invalid JSON")
	}
	delete(cfg, "has_api_token") // response-only field
	cams, _ := cfg["cameras"].([]any)
	action := "add"
	found := false
	for i, c := range cams {
		cm, ok := c.(map[string]any)
		if !ok || !strings.EqualFold(fmt.Sprint(cm["key"]), key) {
			continue
		}
		if st, _ := cm["source_type"].(string); st == "gige_mvs" {
			return errResult("camera " + key + " is a GigE camera; this tool only manages RTSP cameras")
		}
		cm["rtsp_url"] = strings.TrimSpace(args.RtspURL)
		cams[i] = cm
		action, found = "replace", true
	}
	if !found {
		cams = append(cams, map[string]any{"key": key, "source_type": "rtsp", "rtsp_url": strings.TrimSpace(args.RtspURL)})
	}
	cfg["cameras"] = cams

	summary := map[string]any{"action": action, "camera": key, "rtsp": redactRTSP(args.RtspURL), "saved": false}
	if !args.Confirm {
		summary["note"] = "dry run: call again with confirm=true to save"
		raw, _ := json.MarshalIndent(summary, "", "  ")
		return toolResult{Content: []toolContent{{Type: "text", Text: string(raw)}}}
	}
	if _, err := s.api.do(ctx, http.MethodPost, "/api/config", cfg); err != nil {
		return errResult(err.Error())
	}
	summary["saved"] = true
	summary["note"] = "saved; takes effect on the next heartbeat, deployments were not restarted"
	out, _ := json.MarshalIndent(summary, "", "  ")
	return toolResult{Content: []toolContent{{Type: "text", Text: string(out)}}}
}

func (s *server) snapshotCamera(ctx context.Context, raw json.RawMessage) toolResult {
	var args struct {
		CameraKey string `json:"camera_key"`
	}
	if err := json.Unmarshal(raw, &args); err != nil {
		return errResult("invalid arguments")
	}
	key := strings.TrimSpace(args.CameraKey)
	if !cameraKeyPattern.MatchString(key) {
		return errResult("camera_key must be a camera key from live_cameras")
	}
	data, header, err := s.api.doFull(ctx, http.MethodGet, "/api/cameras/"+url.PathEscape(key)+"/snapshot", nil)
	if err != nil {
		return errResult(err.Error())
	}
	if !bytes.HasPrefix(data, []byte{0xFF, 0xD8}) {
		return errResult("edge agent did not return a JPEG")
	}
	note := "snapshot of " + key
	if at := header.Get("X-Captured-At"); at != "" {
		note += ", captured at " + at + " (UTC)"
	}
	return toolResult{Content: []toolContent{
		{Type: "text", Text: note},
		{Type: "image", Data: base64.StdEncoding.EncodeToString(data), MimeType: "image/jpeg"},
	}}
}

func (s *server) restartDeployment(ctx context.Context, raw json.RawMessage) toolResult {
	var args struct {
		DeploymentID string `json:"deployment_id"`
		Confirm      bool   `json:"confirm"`
	}
	if err := json.Unmarshal(raw, &args); err != nil {
		return errResult("invalid arguments")
	}
	id := strings.TrimSpace(args.DeploymentID)
	if !deploymentIDPattern.MatchString(id) {
		return errResult("deployment_id must be an id from edge_status")
	}
	if !args.Confirm {
		return toolResult{Content: []toolContent{{Type: "text", Text: "dry run: nothing restarted. Call again with confirm=true to restart deployment " + id}}}
	}
	if _, err := s.api.do(ctx, http.MethodPost, "/api/deployments/"+url.PathEscape(id)+"/restart", nil); err != nil {
		return errResult(err.Error())
	}
	return toolResult{Content: []toolContent{{Type: "text", Text: "restart requested for deployment " + id + "; check edge_status in a few seconds"}}}
}

// handle returns the response for one request, or nil for a notification.
func (s *server) handle(ctx context.Context, req rpcRequest) *rpcResponse {
	if len(req.ID) == 0 { // notification (e.g. notifications/initialized)
		return nil
	}
	resp := &rpcResponse{JSONRPC: "2.0", ID: req.ID}
	switch req.Method {
	case "initialize":
		resp.Result = map[string]any{
			"protocolVersion": protocolVersion,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": serverName, "version": serverVersion},
		}
	case "ping":
		resp.Result = map[string]any{}
	case "tools/list":
		resp.Result = map[string]any{"tools": tools()}
	case "tools/call":
		var p struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &p); err != nil || p.Name == "" {
			resp.Error = &rpcError{Code: -32602, Message: "invalid params"}
			break
		}
		if len(p.Arguments) == 0 {
			p.Arguments = json.RawMessage("{}")
		}
		resp.Result = s.callTool(ctx, p.Name, p.Arguments)
	default:
		resp.Error = &rpcError{Code: -32601, Message: "method not found: " + req.Method}
	}
	return resp
}

func (s *server) serve(ctx context.Context, in io.Reader, out io.Writer) error {
	sc := bufio.NewScanner(in)
	sc.Buffer(make([]byte, 0, 64<<10), maxLineBytes)
	enc := json.NewEncoder(out)
	for sc.Scan() {
		line := bytes.TrimSpace(sc.Bytes())
		if len(line) == 0 {
			continue
		}
		var req rpcRequest
		if err := json.Unmarshal(line, &req); err != nil {
			if err := enc.Encode(rpcResponse{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcError{Code: -32700, Message: "parse error"}}); err != nil {
				return err
			}
			continue
		}
		if resp := s.handle(ctx, req); resp != nil {
			if err := enc.Encode(resp); err != nil {
				return err
			}
		}
	}
	return sc.Err()
}

func main() {
	api, err := newEdgeAPI(os.Getenv)
	if err != nil {
		fmt.Fprintln(os.Stderr, "edge-mcp:", err)
		os.Exit(2)
	}
	if err := (&server{api: api}).serve(context.Background(), os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "edge-mcp:", err)
		os.Exit(1)
	}
}
