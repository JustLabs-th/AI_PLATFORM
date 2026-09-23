package domain

import (
	"encoding/json"
	"time"
)

type Edge struct {
	ID                string     `db:"id"                   json:"id"`
	ProjectID         *string    `db:"project_id"           json:"project_id,omitempty"`
	EdgeKey           string     `db:"edge_key"             json:"edge_key"`
	Name              string     `db:"name"                 json:"name"`
	EdgeModel         string     `db:"edge_model"           json:"edge_model"`
	SerialNumber      *string    `db:"serial_number"        json:"serial_number,omitempty"`
	APITokenHash      string     `db:"api_token_hash"       json:"-"`
	DeviceType        string     `db:"device_type"          json:"device_type"` // computer_runtime | mobile
	Platform          *string    `db:"platform"             json:"platform,omitempty"`
	AppVersion        *string    `db:"app_version"          json:"app_version,omitempty"`
	LastHeartbeatAt   *time.Time `db:"last_heartbeat_at"    json:"last_heartbeat_at,omitempty"`
	LastHeartbeatIP   *string    `db:"last_heartbeat_ip"    json:"last_heartbeat_ip,omitempty"`
	LastHeartbeatMeta *[]byte    `db:"last_heartbeat_meta"  json:"last_heartbeat_meta,omitempty"`
	Status            string     `db:"status"               json:"status"`        // online | offline
	AccessStatus      string     `db:"access_status"        json:"access_status"` // active | disabled
	AssignedBy        *string    `db:"assigned_by"           json:"assigned_by,omitempty"`
	AssignedAt        *time.Time `db:"assigned_at"           json:"assigned_at,omitempty"`
	CreatedAt         time.Time  `db:"created_at"           json:"created_at"`
	UpdatedAt         time.Time  `db:"updated_at"           json:"updated_at"`
	DeletedAt         *time.Time `db:"deleted_at"           json:"-"`
}

type Camera struct {
	ID               string     `db:"id"                 json:"id"`
	EdgeID           string     `db:"edge_id"            json:"edge_id"`
	CameraKey        string     `db:"camera_key"         json:"camera_key"`
	Name             string     `db:"name"               json:"name"`
	Protocol         string     `db:"protocol"           json:"protocol"`
	RtspURL          string     `db:"rtsp_url"           json:"rtsp_url"`
	Enabled          bool       `db:"enabled"            json:"enabled"`
	Status           *string    `db:"status"             json:"status,omitempty"`
	LastSeenAt       *time.Time `db:"last_seen_at"      json:"last_seen_at,omitempty"`
	LastVerifiedAt   *time.Time `db:"last_verified_at"  json:"last_verified_at,omitempty"`
	LastVerifyReason *string    `db:"last_verify_reason" json:"last_verify_reason,omitempty"`
	CreatedAt        time.Time  `db:"created_at"         json:"created_at"`
	UpdatedAt        time.Time  `db:"updated_at"         json:"updated_at"`
	DeletedAt        *time.Time `db:"deleted_at"        json:"-"`
}

// EdgeWithCameras is returned by admin list-all endpoint.
type EdgeWithCameras struct {
	Edge
	Cameras     []Camera `json:"cameras"`
	ProjectName string   `json:"project_name"`
	ProjectKey  string   `json:"project_key"`
}

func (e Edge) AssignedProjectID() string {
	if e.ProjectID == nil {
		return ""
	}
	return *e.ProjectID
}

const (
	EdgeStatusOnline   = "online"
	EdgeStatusOffline  = "offline"
	EdgeAccessActive   = "active"
	EdgeAccessDisabled = "disabled"

	DeviceTypeComputerRuntime = "computer_runtime"
	DeviceTypeMobile          = "mobile"
)

// HeartbeatPayload — body ที่ edge ส่งมาทุก 30 วินาที
type HeartbeatPayload struct {
	EdgeKey      string          `json:"edge_key"`
	AppVersion   string          `json:"app_version"`
	Platform     string          `json:"platform"`
	Hostname     string          `json:"hostname"`
	DeviceType   string          `json:"device_type"`
	Cameras      []CameraStatus  `json:"cameras"`
	Capabilities json.RawMessage `json:"capabilities"`
	Resources    json.RawMessage `json:"resources"`
	Runtime      json.RawMessage `json:"runtime"`
	ToolHealth   json.RawMessage `json:"tool_health"`
	Storage      json.RawMessage `json:"storage"`
}

type CameraStatus struct {
	CameraKey   string     `json:"camera_key"`
	Status      string     `json:"status"` // connected | no_signal | streaming | stalled | reconnecting | connecting
	LatencyMS   float64    `json:"latency_ms,omitempty"`
	LastFrameAt *time.Time `json:"last_frame_at,omitempty"`
	LastError   string     `json:"last_error,omitempty"`
}

// ModelDownloadInfo — ข้อมูลที่ส่งให้ edge เพื่อโหลด model
type ModelDownloadInfo struct {
	ModelVersionID string  `json:"model_version_id"`
	VersionNum     int     `json:"version_num"`
	DownloadURL    string  `json:"download_url"` // presigned URL จาก MinIO
	OnnxURL        string  `json:"onnx_url"`     // presigned URL สำหรับ .onnx (mobile ใช้)
	ExpiresAt      string  `json:"expires_at"`
	TaskType       string  `json:"task_type"`
	OutputMetadata RawJSON `json:"output_metadata"`
	DeviceType     string  `json:"device_type"` // บอก edge ว่าเป็น format ไหน
}
