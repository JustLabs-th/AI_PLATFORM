package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Client struct {
	mu       sync.RWMutex
	base     string
	http     *http.Client
	pollHTTP *http.Client // longer timeout for the capture-requests long-poll
}

// SetBase updates the destination used by subsequent requests. The local
// configuration UI can change ServerURL at runtime, so the long-lived
// heartbeat client must not retain the startup URL forever.
func (c *Client) SetBase(serverURL string) {
	c.mu.Lock()
	c.base = strings.TrimSuffix(strings.TrimSpace(serverURL), "/")
	c.mu.Unlock()
}

func (c *Client) url(path string) string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.base + path
}

func NewClient(serverURL string) *Client {
	transport := &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
	}
	return &Client{
		base: serverURL,
		http: &http.Client{
			Timeout:   15 * time.Second,
			Transport: transport,
		},
		// The capture long-poll blocks server-side for RTSP_LONGPOLL_SECONDS
		// (default 18s); this client's timeout must exceed that plus slack,
		// or every poll gets truncated locally before the server can respond.
		pollHTTP: &http.Client{
			Timeout:   45 * time.Second,
			Transport: transport,
		},
	}
}

// ── DTOs ─────────────────────────────────────────────────────────────────────

type RegisterRequest struct {
	ProjectKey string `json:"project_key"`
	EdgeKey    string `json:"edge_key"`
	Name       string `json:"name"`
	DeviceType string `json:"device_type"`
}

type RegisterResponse struct {
	Token string `json:"token"`
}

type HeartbeatRequest struct {
	EdgeKey      string           `json:"edge_key"`
	AppVersion   string           `json:"app_version"`
	Platform     string           `json:"platform"`
	Hostname     string           `json:"hostname"`
	DeviceType   string           `json:"device_type"`
	Cameras      []CameraStatus   `json:"cameras"`
	Capabilities EdgeCapabilities `json:"capabilities"`
	Resources    ResourceHealth   `json:"resources"`
	Runtime      RuntimeHealth    `json:"runtime"`
	ToolHealth   []ToolHealth     `json:"tool_health"`
	Storage      StorageHealth    `json:"storage"`
}

type EdgeCapabilities struct {
	Platform            string   `json:"platform"`
	PythonVersions      []string `json:"python_versions"`
	RuntimeAPIVersion   string   `json:"runtime_api_version"`
	CachedRuntimeHashes []string `json:"cached_runtime_hashes"`
}

type HeartbeatResponse struct {
	OK    bool       `json:"ok"`
	Model *ModelInfo `json:"model,omitempty"`
}

type ModelInfo struct {
	ModelVersionID string `json:"model_version_id"`
	VersionNum     int    `json:"version_num"`
	DownloadURL    string `json:"download_url"`
	OnnxURL        string `json:"onnx_url"`
	DeviceType     string `json:"device_type"`
}

type DatasetInfo struct {
	ID          string `json:"id"`
	ProjectID   string `json:"project_id"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

type ListDatasetsResponse struct {
	Data []DatasetInfo `json:"data"`
}

type UploadImageResponse struct {
	Data map[string]any `json:"data"`
}

type EventSource struct {
	NodeID   string  `json:"node_id"`
	ToolKey  string  `json:"tool_key"`
	CameraID *string `json:"camera_id,omitempty"`
}

type EventTrace struct {
	TraceID string `json:"trace_id,omitempty"`
	SpanID  string `json:"span_id,omitempty"`
}

type EventEnvelope struct {
	EnvelopeVersion   int             `json:"envelope_version"`
	EventID           string          `json:"event_id"`
	EventType         string          `json:"event_type"`
	OccurredAt        time.Time       `json:"occurred_at"`
	ProjectID         string          `json:"project_id"`
	WorkflowVersionID string          `json:"workflow_version_id"`
	DeploymentID      string          `json:"deployment_id"`
	EdgeID            string          `json:"edge_id"`
	SchemaVersion     int             `json:"schema_version"`
	PersistenceMode   string          `json:"persistence_mode,omitempty"`
	Source            EventSource     `json:"source"`
	Trace             EventTrace      `json:"trace,omitempty"`
	Payload           json.RawMessage `json:"payload"`
}

type EventIngestResult struct {
	EventID         string `json:"event_id"`
	Accepted        bool   `json:"accepted"`
	Duplicate       bool   `json:"duplicate"`
	PersistenceMode string `json:"persistence_mode"`
	PayloadRetained bool   `json:"payload_retained"`
}

type EventIngestResponse struct {
	Data EventIngestResult `json:"data"`
}

// CaptureRequestDTO is what ai-service hands back from a claimed long-poll —
// mirrors ai-service's edge-facing GET /v1/edge/capture-requests response.
type CaptureRequestDTO struct {
	ID        string  `json:"id"`
	Kind      string  `json:"kind"`
	CameraKey string  `json:"camera_key"`
	DatasetID *string `json:"dataset_id,omitempty"`
}

type captureRequestPollResponse struct {
	Data *CaptureRequestDTO `json:"data"`
}

// LiveSessionDTO is what ai-service hands back from a claimed live-preview
// long-poll — mirrors ai-service's edge-facing GET /v1/edge/live-sessions
// response (plan.md §7.1).
type LiveSessionDTO struct {
	ID          string `json:"id"`
	CameraKey   string `json:"camera_key"`
	MaxWidth    int    `json:"max_width"`
	FPS         int    `json:"fps"`
	JPEGQuality int    `json:"jpeg_quality"`
}

type liveSessionPollResponse struct {
	Data *LiveSessionDTO `json:"data"`
}

type liveFramePostResponse struct {
	Data struct {
		Continue bool `json:"continue"`
	} `json:"data"`
}

// DeploymentDTO mirrors ai-service's domain.WorkflowDeployment fields the
// Edge supervisor needs — status/revision to reconcile, config overrides to
// merge into the version's node configs before running.
type DeploymentDTO struct {
	ID                string          `json:"id"`
	ProjectID         string          `json:"project_id"`
	EdgeID            string          `json:"edge_id"`
	WorkflowVersionID string          `json:"workflow_version_id"`
	Status            string          `json:"status"`
	DesiredRevision   int             `json:"desired_revision"`
	DeployedRevision  int             `json:"deployed_revision"`
	ConfigOverrides   json.RawMessage `json:"config_overrides"`
	ModelVersionID    *string         `json:"model_version_id,omitempty"`
}

// ModelDownloadInfo mirrors ai-service's domain.ModelDownloadInfo — a
// presigned download URL for one specific model version.
type ModelDownloadInfo struct {
	ModelVersionID string `json:"model_version_id"`
	VersionNum     int    `json:"version_num"`
	DownloadURL    string `json:"download_url"`
	OnnxURL        string `json:"onnx_url"`
	ExpiresAt      string `json:"expires_at"`
	DeviceType     string `json:"device_type"`
}

type modelDownloadResponse struct {
	Data *ModelDownloadInfo `json:"data"`
}

type deploymentsPollResponse struct {
	Data   []DeploymentDTO `json:"data"`
	Cursor string          `json:"cursor"`
}

// WorkflowVersionDTO carries a published version's immutable definition +
// resolved runtime lock, fetched once per version ID and cached forever
// locally (versions never change after publish).
type WorkflowVersionDTO struct {
	ID              string          `json:"id"`
	DefinitionJSON  json.RawMessage `json:"definition_json"`
	RuntimeLockJSON json.RawMessage `json:"runtime_lock_json"`
	RuntimeHash     string          `json:"runtime_hash"`
}

type workflowVersionResponse struct {
	Data *WorkflowVersionDTO `json:"data"`
}

// RuntimeInstallationDTO mirrors ai-service's domain.WorkflowRuntimeInstallation.
type RuntimeInstallationDTO struct {
	ID        string `json:"id"`
	RuntimeID string `json:"runtime_id"`
	EdgeID    string `json:"edge_id"`
	Status    string `json:"status"`
}

// RuntimeDTO mirrors ai-service's domain.WorkflowRuntime — the immutable
// package manifest an installation task resolves against.
type RuntimeDTO struct {
	ID            string          `json:"id"`
	RuntimeHash   string          `json:"runtime_hash"`
	PythonVersion string          `json:"python_version"`
	LockJSON      json.RawMessage `json:"lock_json"`
}

type nextInstallationResponse struct {
	Installation *RuntimeInstallationDTO `json:"installation"`
	Runtime      *RuntimeDTO             `json:"runtime"`
}

type HTTPError struct {
	StatusCode int
	Message    string
}

func (e *HTTPError) Error() string {
	return fmt.Sprintf("HTTP %d: %s", e.StatusCode, e.Message)
}

// ── API calls ─────────────────────────────────────────────────────────────────

// Register calls POST /v1/edge/register using the REGISTRATION_SECRET.
// Returns the plaintext API token for this edge device.
func (c *Client) Register(cfg *Config) (string, error) {
	req := RegisterRequest{
		ProjectKey: cfg.ProjectKey,
		EdgeKey:    cfg.EdgeKey,
		Name:       cfg.EdgeName,
		DeviceType: cfg.DeviceType,
	}
	var resp RegisterResponse
	if err := c.post("/v1/edge/register", cfg.RegistrationSecret, req, &resp); err != nil {
		return "", err
	}
	if resp.Token == "" {
		return "", fmt.Errorf("server returned empty token")
	}
	return resp.Token, nil
}

// Heartbeat calls POST /v1/edge/heartbeat using the edge API token.
func (c *Client) Heartbeat(cfg *Config, cameras []CameraStatus) (*HeartbeatResponse, error) {
	req := productionHeartbeat(cfg, cameras)
	var resp HeartbeatResponse
	if err := c.post("/v1/edge/heartbeat", cfg.APIToken, req, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

// ListDatasets calls GET /v1/edge/datasets using the edge API token.
func (c *Client) ListDatasets(cfg *Config) ([]DatasetInfo, error) {
	var resp ListDatasetsResponse
	if err := c.get("/v1/edge/datasets", cfg.APIToken, &resp); err != nil {
		return nil, err
	}
	return resp.Data, nil
}

// UploadImage uploads a raw image byte slice to the dataset.
func (c *Client) UploadImage(cfg *Config, datasetID, filename string, fileBytes []byte) (map[string]any, error) {
	var resp UploadImageResponse
	path := fmt.Sprintf("/v1/edge/datasets/%s/images/upload", datasetID)
	err := c.postMultipart(path, cfg.APIToken, "image", filename, fileBytes, &resp)
	if err != nil {
		return nil, err
	}
	return resp.Data, nil
}

// PollCaptureRequest long-polls GET /v1/edge/capture-requests using the edge
// API token. Blocks server-side up to ~RTSP_LONGPOLL_SECONDS; returns
// (nil, nil) on a 204 (nothing pending), ctx cancellation, or timeout.
func (c *Client) PollCaptureRequest(ctx context.Context, cfg *Config) (*CaptureRequestDTO, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url("/v1/edge/capture-requests"), nil)
	if err != nil {
		return nil, err
	}
	if cfg.APIToken != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.APIToken)
	}
	resp, err := c.pollHTTP.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, nil
		}
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNoContent {
		return nil, nil
	}
	if resp.StatusCode >= 400 {
		var errBody map[string]string
		json.NewDecoder(resp.Body).Decode(&errBody)
		return nil, &HTTPError{StatusCode: resp.StatusCode, Message: errBody["error"]}
	}
	var out captureRequestPollResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// PostCaptureResult reports a successful dataset_capture — the image is
// already uploaded via UploadImage; this only links it to the request.
func (c *Client) PostCaptureResult(cfg *Config, requestID, imageID string) error {
	body := map[string]string{"image_id": imageID}
	return c.post(fmt.Sprintf("/v1/edge/capture-requests/%s/result", requestID), cfg.APIToken, body, &struct{}{})
}

// PostCaptureSnapshot reports a successful preview snapshot capture.
func (c *Client) PostCaptureSnapshot(cfg *Config, requestID string, data []byte) error {
	path := fmt.Sprintf("/v1/edge/capture-requests/%s/result", requestID)
	return c.postMultipart(path, cfg.APIToken, "image", "snapshot.jpg", data, &struct{}{})
}

// PostCaptureFailure reports that a capture request could not be fulfilled.
func (c *Client) PostCaptureFailure(cfg *Config, requestID, code, message string) error {
	body := map[string]string{"status": "failed", "error_code": code, "error_message": message}
	return c.post(fmt.Sprintf("/v1/edge/capture-requests/%s/result", requestID), cfg.APIToken, body, &struct{}{})
}

// PollLiveSession long-polls GET /v1/edge/live-sessions using the edge API
// token. Blocks server-side up to ~LIVE_PREVIEW_LONGPOLL_SECONDS; returns
// (nil, nil) on a 204 (nothing pending), ctx cancellation, or timeout.
func (c *Client) PollLiveSession(ctx context.Context, cfg *Config) (*LiveSessionDTO, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url("/v1/edge/live-sessions"), nil)
	if err != nil {
		return nil, err
	}
	if cfg.APIToken != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.APIToken)
	}
	resp, err := c.pollHTTP.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, nil
		}
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNoContent {
		return nil, nil
	}
	if resp.StatusCode >= 400 {
		var errBody map[string]string
		json.NewDecoder(resp.Body).Decode(&errBody)
		return nil, &HTTPError{StatusCode: resp.StatusCode, Message: errBody["error"]}
	}
	var out liveSessionPollResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return nil, err
	}
	return out.Data, nil
}

// PostLiveSessionState reports a live-preview session's active/failed state.
func (c *Client) PostLiveSessionState(cfg *Config, sessionID, status, errorCode, errorMessage string) error {
	body := map[string]string{"status": status}
	if errorCode != "" {
		body["error_code"] = errorCode
	}
	if errorMessage != "" {
		body["error_message"] = errorMessage
	}
	return c.post(fmt.Sprintf("/v1/edge/live-sessions/%s/state", sessionID), cfg.APIToken, body, &struct{}{})
}

// PostLiveSessionFrame uploads one JPEG frame for a live-preview session.
// Returns whether the caller should keep streaming (the server reports
// false once the session has ended, letting the Edge stop FFmpeg promptly
// without a separate poll).
func (c *Client) PostLiveSessionFrame(ctx context.Context, cfg *Config, sessionID string, seq uint64, data []byte) (bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.url(fmt.Sprintf("/v1/edge/live-sessions/%s/frames", sessionID)), bytes.NewReader(data))
	if err != nil {
		return false, err
	}
	req.Header.Set("Content-Type", "image/jpeg")
	req.Header.Set("X-Frame-Sequence", strconv.FormatUint(seq, 10))
	if cfg.APIToken != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.APIToken)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		var errBody map[string]string
		json.NewDecoder(resp.Body).Decode(&errBody)
		return false, &HTTPError{StatusCode: resp.StatusCode, Message: errBody["error"]}
	}
	var out liveFramePostResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return true, nil // response body malformed — assume continue rather than stopping a healthy stream
	}
	return out.Data.Continue, nil
}

// PollDeployments long-polls GET /v1/edge/deployments?since=<cursor> using
// the edge API token. The server returns immediately whenever the
// fingerprint of the current desired-state snapshot differs from `since`
// (including the very first call, with since=""), otherwise it blocks up
// to ~18s before returning current truth anyway. Always pass the returned
// cursor into the next call — an empty/wrong cursor here would make every
// poll return instantly even with nothing new, hot-looping the caller.
// Returns (nil, "", nil) on ctx cancellation.
func (c *Client) PollDeployments(ctx context.Context, cfg *Config, since string) ([]DeploymentDTO, string, error) {
	path := "/v1/edge/deployments"
	if since != "" {
		path += "?since=" + url.QueryEscape(since)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url(path), nil)
	if err != nil {
		return nil, "", err
	}
	if cfg.APIToken != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.APIToken)
	}
	resp, err := c.pollHTTP.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, "", nil
		}
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		var errBody map[string]string
		json.NewDecoder(resp.Body).Decode(&errBody)
		return nil, "", &HTTPError{StatusCode: resp.StatusCode, Message: errBody["error"]}
	}
	var out deploymentsPollResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return nil, "", err
	}
	return out.Data, out.Cursor, nil
}

// GetWorkflowVersion fetches a published version's definition + runtime
// lock. Callers should cache the result by version ID — versions are
// immutable, so the same ID never needs refetching.
func (c *Client) GetWorkflowVersion(cfg *Config, versionID string) (*WorkflowVersionDTO, error) {
	var resp workflowVersionResponse
	if err := c.get(fmt.Sprintf("/v1/edge/workflow-versions/%s", versionID), cfg.APIToken, &resp); err != nil {
		return nil, err
	}
	if resp.Data == nil {
		return nil, fmt.Errorf("server returned no workflow version data")
	}
	return resp.Data, nil
}

// PostDeploymentStatus reports a deployment's current run status back to
// ai-service via the existing progress-report contract
// ({status, progress, message, error}). Revision reconciliation (matching
// deployed_revision to desired_revision) is not part of this increment —
// see plan.md's Phase 7 "Next" list.
func (c *Client) PostDeploymentStatus(cfg *Config, deploymentID, status, message, errMsg string, deployedRevision *int) error {
	progress := map[string]int{"pending": 0, "deploying": 25, "building_runtime": 35, "downloading": 45, "installing": 65, "starting": 85, "running": 100, "deployed": 100, "failed": 100}[status]
	body := map[string]any{"status": status, "progress": progress, "message": message, "error": errMsg}
	if deployedRevision != nil {
		body["deployed_revision"] = *deployedRevision
	}
	return c.post(fmt.Sprintf("/v1/edge/deployments/%s/status", deploymentID), cfg.APIToken, body, &struct{}{})
}

// GetDeploymentModel fetches a presigned download URL for the model version
// nodeKey's Model node resolves to (an empty model_key on that node means
// "this project's latest trained version" — resolved server-side, fresh on
// every call). Returns (nil, nil) on 404 — a node with no trained model
// available yet, or the deployment/node not found, is a normal, non-error
// outcome here rather than an HTTPError.
func (c *Client) GetDeploymentModel(cfg *Config, deploymentID, nodeKey string) (*ModelDownloadInfo, error) {
	var resp modelDownloadResponse
	err := c.get(fmt.Sprintf("/v1/edge/deployments/%s/model?node_key=%s", deploymentID, url.QueryEscape(nodeKey)), cfg.APIToken, &resp)
	if err != nil {
		if httpErr, ok := err.(*HTTPError); ok && httpErr.StatusCode == http.StatusNotFound {
			return nil, nil
		}
		return nil, err
	}
	return resp.Data, nil
}

// GetNextRuntimeInstallation claims the next queued runtime-install task for
// this edge, or (nil, nil, nil) if none is queued.
func (c *Client) GetNextRuntimeInstallation(cfg *Config) (*RuntimeInstallationDTO, *RuntimeDTO, error) {
	var resp nextInstallationResponse
	if err := c.get("/v1/edge/runtime-installations/next", cfg.APIToken, &resp); err != nil {
		return nil, nil, err
	}
	return resp.Installation, resp.Runtime, nil
}

// PostInstallProgress reports incremental runtime-install progress.
func (c *Client) PostInstallProgress(cfg *Config, installationID, status string, progress int, message string) error {
	body := map[string]any{"status": status, "progress": progress, "message": message}
	return c.post(fmt.Sprintf("/v1/edge/runtime-installations/%s/progress", installationID), cfg.APIToken, body, &struct{}{})
}

// PostInstallComplete reports a runtime install finished successfully.
func (c *Client) PostInstallComplete(cfg *Config, installationID string) error {
	return c.post(fmt.Sprintf("/v1/edge/runtime-installations/%s/complete", installationID), cfg.APIToken, map[string]any{}, &struct{}{})
}

// PostInstallFailed reports a runtime install failed.
func (c *Client) PostInstallFailed(cfg *Config, installationID, errMsg string) error {
	body := map[string]string{"error": errMsg}
	return c.post(fmt.Sprintf("/v1/edge/runtime-installations/%s/failed", installationID), cfg.APIToken, body, &struct{}{})
}

// IngestEvent delivers one durable spool record using the per-edge API token.
func (c *Client) IngestEvent(cfg *Config, envelope EventEnvelope) (*EventIngestResult, error) {
	var resp EventIngestResponse
	if err := c.post("/v1/edge/events", cfg.APIToken, envelope, &resp); err != nil {
		return nil, err
	}
	return &resp.Data, nil
}

// ── internal ──────────────────────────────────────────────────────────────────

func (c *Client) post(path, bearerToken string, body, out any) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPost, c.url(path), bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if bearerToken != "" {
		req.Header.Set("Authorization", "Bearer "+bearerToken)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		var errBody map[string]string
		json.NewDecoder(resp.Body).Decode(&errBody)
		return &HTTPError{StatusCode: resp.StatusCode, Message: errBody["error"]}
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (c *Client) get(path, bearerToken string, out any) error {
	req, err := http.NewRequest(http.MethodGet, c.url(path), nil)
	if err != nil {
		return err
	}
	if bearerToken != "" {
		req.Header.Set("Authorization", "Bearer "+bearerToken)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		var errBody map[string]string
		json.NewDecoder(resp.Body).Decode(&errBody)
		return &HTTPError{StatusCode: resp.StatusCode, Message: errBody["error"]}
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (c *Client) postMultipart(path, bearerToken, fieldName, filename string, fileBytes []byte, out any) error {
	bodyBuf := &bytes.Buffer{}
	bodyWriter := multipart.NewWriter(bodyBuf)

	fileWriter, err := bodyWriter.CreateFormFile(fieldName, filename)
	if err != nil {
		return err
	}

	_, err = io.Copy(fileWriter, bytes.NewReader(fileBytes))
	if err != nil {
		return err
	}

	bodyWriter.Close()

	req, err := http.NewRequest(http.MethodPost, c.url(path), bodyBuf)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", bodyWriter.FormDataContentType())
	if bearerToken != "" {
		req.Header.Set("Authorization", "Bearer "+bearerToken)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		var errBody map[string]string
		json.NewDecoder(resp.Body).Decode(&errBody)
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, errBody["error"])
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (c *Client) UploadEventEvidence(cfg *Config, eventID, kind, filename string, data []byte) error {
	body := &bytes.Buffer{}
	w := multipart.NewWriter(body)
	_ = w.WriteField("kind", kind)
	part, err := w.CreateFormFile("file", filename)
	if err != nil {
		return err
	}
	if _, err = part.Write(data); err != nil {
		return err
	}
	_ = w.Close()
	req, err := http.NewRequest(http.MethodPost, c.url("/v1/edge/events/"+eventID+"/evidence"), body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", w.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+cfg.APIToken)
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("evidence upload HTTP %d", resp.StatusCode)
	}
	return nil
}
