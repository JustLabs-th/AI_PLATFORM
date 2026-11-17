package domain

import (
	"regexp"
	"time"
)

var updateIdentity = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
var updateVersion = regexp.MustCompile(`^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$`)
var updateFingerprint = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.+-]{1,180}$`)
var updateKeyID = regexp.MustCompile(`^[0-9a-f]{64}$`)

func (r *EdgeUpdateReport) Sanitized() *EdgeUpdateReport {
	if r == nil {
		return nil
	}
	out := *r
	if !updateFingerprint.MatchString(out.Fingerprint) {
		out.Fingerprint = ""
	}
	if !updateKeyID.MatchString(out.KeyID) {
		out.KeyID = ""
	}
	if out.Architecture != "arm64" && out.Architecture != "amd64" {
		out.Architecture = ""
	}
	if !updateIdentity.MatchString(out.RequestID) || !updateVersion.MatchString(out.Version) || !ValidEdgeUpdateState(out.State) {
		out.RequestID, out.Version, out.State, out.ErrorCode = "", "", "", ""
	}
	switch out.ErrorCode {
	case "", "preview_active", "workflow_active", "deployment_transition", "ingest_unhealthy", "download_failed", "verify_failed", "install_failed", "native_unhealthy", "crash_loop", "interrupted_install":
	default:
		out.ErrorCode = ""
	}
	return &out
}

type EdgeRelease struct {
	ID           string    `db:"id" json:"id"`
	Version      string    `db:"version" json:"version"`
	Fingerprint  string    `db:"runtime_fingerprint" json:"runtime_fingerprint"`
	Architecture string    `db:"architecture" json:"architecture"`
	SHA256       string    `db:"sha256" json:"sha256"`
	Signature    string    `db:"signature" json:"signature"`
	KeyID        string    `db:"key_id" json:"key_id"`
	ObjectKey    string    `db:"object_key" json:"-"`
	Size         int64     `db:"size_bytes" json:"size_bytes"`
	CreatedBy    string    `db:"created_by" json:"created_by"`
	CreatedAt    time.Time `db:"created_at" json:"created_at"`
}

type EdgeUpdateJob struct {
	ID             string    `db:"id" json:"id"`
	EdgeID         string    `db:"edge_id" json:"edge_id"`
	ReleaseID      string    `db:"release_id" json:"release_id"`
	Version        string    `db:"version" json:"version"`
	Trigger        string    `db:"trigger" json:"trigger"`
	State          string    `db:"state" json:"state"`
	ErrorCode      string    `db:"error_code" json:"error_code"`
	AllowDowngrade bool      `db:"allow_downgrade" json:"allow_downgrade"`
	RequestedBy    string    `db:"requested_by" json:"requested_by"`
	CreatedAt      time.Time `db:"created_at" json:"created_at"`
	UpdatedAt      time.Time `db:"updated_at" json:"updated_at"`
}

// EdgeUpdateReport contains only bounded state codes, never transport errors or URLs.
type EdgeUpdateReport struct {
	Supported    bool   `json:"supported"`
	GuardReady   bool   `json:"guard_ready"`
	KeyID        string `json:"key_id"`
	Fingerprint  string `json:"runtime_fingerprint"`
	Architecture string `json:"architecture"`
	RequestID    string `json:"request_id,omitempty"`
	Version      string `json:"version,omitempty"`
	State        string `json:"state,omitempty"`
	ErrorCode    string `json:"error_code,omitempty"`
}

type EdgeUpdateOffer struct {
	Format         string `json:"format"`
	RequestID      string `json:"request_id"`
	Version        string `json:"version"`
	URL            string `json:"url"`
	SHA256         string `json:"sha256"`
	Signature      string `json:"signature"`
	Fingerprint    string `json:"runtime_fingerprint"`
	Trigger        string `json:"trigger"`
	AllowDowngrade bool   `json:"allow_downgrade"`
}

func EdgeUpdateTerminal(state string) bool {
	return state == "succeeded" || state == "failed" || state == "rolled_back"
}

func ValidEdgeUpdateState(state string) bool {
	switch state {
	case "deferred", "downloading", "verifying", "installed_unverified", "succeeded", "failed", "rolled_back":
		return true
	default:
		return false
	}
}
