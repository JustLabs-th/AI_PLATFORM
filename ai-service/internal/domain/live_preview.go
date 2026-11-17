package domain

import "time"

// LiveSession is a short-lived, in-memory-only Edge-camera live preview
// session (see plan.md §7.1). Unlike CaptureRequest it is never persisted to
// Postgres — no frame or session state survives an ai-service restart, and
// none of it is ever written to logs, disk, or object storage. The hub
// (internal/hub) owns the actual session map and latest-frame buffer; this
// type is the shared vocabulary between the hub, usecase, and handler
// layers.
type LiveSession struct {
	ID            string
	ProjectID     string
	EdgeID        string
	CameraID      string
	CameraKey     string
	Mode          string // raw | ai
	DeploymentID  string // required for ai mode; selects one Workflow overlay
	RequestedBy   string
	Status        string
	ErrorCode     *string
	ErrorMessage  *string
	CreatedAt     time.Time
	UpdatedAt     time.Time
	IdleExpiresAt time.Time // refreshed on every frame push/read; session times out if idle too long
	HardExpiresAt time.Time // absolute cap regardless of activity
}

const (
	LivePreviewModeRaw = "raw"
	LivePreviewModeAI  = "ai"
	// LivePreviewModeStill is a raw preview at the camera's own resolution. The zone
	// editor opens it only long enough to grab one frame; the regular raw preview
	// is capped at 1280x720 so a long-running viewer stays cheap.
	LivePreviewModeStill = "still"

	LiveSessionStatusPending = "pending"
	LiveSessionStatusActive  = "active"
	LiveSessionStatusFailed  = "failed"
	LiveSessionStatusStopped = "stopped"
	LiveSessionStatusExpired = "expired"

	// LiveErr* are the closed set of machine-readable failure reasons
	// reported for a live session — surfaced only in
	// LiveSession.ErrorCode/ErrorMessage, never FFmpeg stderr or an RTSP
	// URL.
	LiveErrCameraUnreachable = "camera_unreachable"
	LiveErrCameraDisabled    = "camera_disabled"
	LiveErrFfmpegFailed      = "ffmpeg_failed"
	LiveErrSessionExpired    = "session_expired"
	LiveErrFrameTooLarge     = "frame_too_large"
	LiveErrUnsupportedFrame  = "unsupported_frame_format"
)

// LiveFrame is the single most-recent JPEG frame held for a session, kept
// only in the hub's in-process memory — never written to disk, DB, or logs.
type LiveFrame struct {
	Sequence    uint64
	Data        []byte
	ContentType string
	UpdatedAt   time.Time
}

// IsTerminal reports whether status is a state the session cannot leave.
func LiveSessionStatusIsTerminal(status string) bool {
	switch status {
	case LiveSessionStatusFailed, LiveSessionStatusStopped, LiveSessionStatusExpired:
		return true
	default:
		return false
	}
}
