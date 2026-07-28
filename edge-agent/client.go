package main

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"sync"
	"time"
)

type Client struct {
	mu   sync.RWMutex
	base string
	http *http.Client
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
	return &Client{
		base: serverURL,
		http: &http.Client{
			Timeout: 15 * time.Second,
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
			},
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
	DeviceType   string           `json:"device_type"`
	Cameras      []CameraStatus   `json:"cameras"`
	Capabilities EdgeCapabilities `json:"capabilities"`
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
	req := HeartbeatRequest{
		EdgeKey:      cfg.EdgeKey,
		AppVersion:   version,
		Platform:     platform(),
		DeviceType:   cfg.DeviceType,
		Cameras:      cameras,
		Capabilities: RuntimeCapabilities(),
	}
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
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, errBody["error"])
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
