package domain

import "time"

// CaptureRequest is a browser-initiated request to grab a single RTSP frame
// — either a throwaway preview snapshot or a frame persisted into a Dataset
// — fulfilled either by the camera's owning Edge (CameraSource=edge) or by
// ai-service itself (CameraSource=direct, given a caller-supplied rtsp_url).
// For edge captures the Edge already holds the RTSP URL/credentials
// locally; for direct captures the caller supplies the URL per request — it
// is never persisted here (may embed credentials), only held in memory for
// the duration of the capture. Neither path ever returns credentials to the
// browser.
type CaptureRequest struct {
	ID               string    `db:"id"                 json:"id"`
	ProjectID        string    `db:"project_id"         json:"project_id"`
	EdgeID           *string   `db:"edge_id"            json:"edge_id,omitempty"`
	CameraID         *string   `db:"camera_id"          json:"camera_id,omitempty"`
	CameraSource     string    `db:"camera_source"      json:"camera_source"`
	DatasetID        *string   `db:"dataset_id"         json:"dataset_id,omitempty"`
	Kind             string    `db:"kind"               json:"kind"`
	Status           string    `db:"status"             json:"status"`
	RequestedBy      string    `db:"requested_by"       json:"requested_by"`
	ResultImageID    *string   `db:"result_image_id"    json:"result_image_id,omitempty"`
	ResultStorageKey *string   `db:"result_storage_key" json:"-"`
	ErrorCode        *string   `db:"error_code"         json:"error_code,omitempty"`
	ErrorMessage     *string   `db:"error_message"      json:"error_message,omitempty"`
	CreatedAt        time.Time `db:"created_at"         json:"created_at"`
	UpdatedAt        time.Time `db:"updated_at"         json:"updated_at"`
	ExpiresAt        time.Time `db:"expires_at"         json:"expires_at"`
}

const (
	CaptureSourceEdge   = "edge"
	CaptureSourceDirect = "direct"

	CaptureKindSnapshot       = "snapshot"
	CaptureKindDatasetCapture = "dataset_capture"

	CaptureStatusPending    = "pending"
	CaptureStatusInProgress = "in_progress"
	CaptureStatusSucceeded  = "succeeded"
	CaptureStatusFailed     = "failed"
	CaptureStatusTimeout    = "timeout"

	// CaptureErr* are the closed set of machine-readable failure reasons an
	// Edge (or ai-service's own timeout/network-policy path) can report.
	// They surface only in CaptureRequest.ErrorCode, never as a generic
	// HTTP error envelope.
	CaptureErrCameraUnreachable = "camera_unreachable"
	CaptureErrCameraTimeout     = "camera_timeout"
	CaptureErrCameraDisabled    = "camera_disabled"
	CaptureErrFfmpegFailed      = "ffmpeg_failed"
	CaptureErrUploadFailed      = "upload_failed"
	CaptureErrNetworkNotAllowed = "network_not_allowed"
	CaptureErrInvalidURL        = "invalid_rtsp_url"
)
