package domain

import (
	"encoding/json"
	"time"
)

// ── Workflow ──────────────────────────────────────────────────────────────────

// Workflow is the editable unit of Python Tool Workflow — it stores metadata
// and the current draft graph (React Flow nodes + edges + code blocks).
type Workflow struct {
	ID          string          `db:"id"           json:"id"`
	ProjectID   string          `db:"project_id"   json:"project_id"`
	WorkflowKey string          `db:"workflow_key" json:"workflow_key"`
	Name        string          `db:"name"         json:"name"`
	Description string          `db:"description"  json:"description"`
	Status      string          `db:"status"       json:"status"` // draft|active|archived
	// EdgeID is the one Edge this workflow runs on (one Edge, one workflow); nil only for a workflow
	// created before that rule, which is assigned once before its next deploy.
	EdgeID      *string         `db:"edge_id"      json:"edge_id"`
	DraftJSON   json.RawMessage `db:"draft_json"   json:"draft_json"`
	CreatedBy   string          `db:"created_by"   json:"created_by"`
	UpdatedBy   string          `db:"updated_by"   json:"updated_by"`
	CreatedAt   time.Time       `db:"created_at"   json:"created_at"`
	UpdatedAt   time.Time       `db:"updated_at"   json:"updated_at"`
}

// WorkflowVersion is an immutable, published snapshot of a Workflow definition.
type WorkflowVersion struct {
	ID              string          `db:"id"                 json:"id"`
	WorkflowID      string          `db:"workflow_id"        json:"workflow_id"`
	VersionNum      int             `db:"version_num"        json:"version_num"`
	DefinitionJSON  json.RawMessage `db:"definition_json"    json:"definition_json"`
	ChangeNote      string          `db:"change_note"        json:"change_note"`
	DefinitionSHA   string          `db:"definition_sha256"  json:"definition_sha256"`
	RuntimeLockJSON json.RawMessage `db:"runtime_lock_json"  json:"runtime_lock_json,omitempty"`
	RuntimeHash     *string         `db:"runtime_hash"       json:"runtime_hash,omitempty"`
	RuntimeStatus   string          `db:"runtime_status"     json:"runtime_status"`
	CreatedBy       string          `db:"created_by"         json:"created_by"`
	CreatedAt       time.Time       `db:"created_at"         json:"created_at"`
}

// ── Runtime ───────────────────────────────────────────────────────────────────

// WorkflowRuntimeSession is a live sandbox for interactive block execution.
type WorkflowRuntimeSession struct {
	ID             string          `db:"id"               json:"id"`
	WorkflowID     string          `db:"workflow_id"      json:"workflow_id"`
	UserID         string          `db:"user_id"          json:"user_id"`
	DefinitionJSON json.RawMessage `db:"definition_json" json:"definition_json"`
	Status         string          `db:"status"           json:"status"` // starting|ready|running|stopping|stopped|failed|expired
	RuntimeID      *string         `db:"runtime_id"       json:"runtime_id,omitempty"`
	StartedAt      time.Time       `db:"started_at"       json:"started_at"`
	LastActivityAt time.Time       `db:"last_activity_at" json:"last_activity_at"`
	StoppedAt      *time.Time      `db:"stopped_at"       json:"stopped_at,omitempty"`
	LastError      *string         `db:"last_error"       json:"last_error,omitempty"`
}

// WorkflowExecution records a single block run, run-all, or deployed execution.
type WorkflowExecution struct {
	ID                string          `db:"id"                   json:"id"`
	SessionID         *string         `db:"session_id"           json:"session_id,omitempty"`
	WorkflowID        string          `db:"workflow_id"          json:"workflow_id"`
	WorkflowVersionID *string         `db:"workflow_version_id"  json:"workflow_version_id,omitempty"`
	ExecutionType     string          `db:"execution_type"       json:"execution_type"` // block|run_all|deployed
	BlockID           *string         `db:"block_id"             json:"block_id,omitempty"`
	Status            string          `db:"status"               json:"status"` // queued|running|completed|failed|cancelled|timeout
	StartedBy         string          `db:"started_by"           json:"started_by"`
	StartedAt         *time.Time      `db:"started_at"           json:"started_at,omitempty"`
	CompletedAt       *time.Time      `db:"completed_at"         json:"completed_at,omitempty"`
	DurationMs        *int64          `db:"duration_ms"          json:"duration_ms,omitempty"`
	ResultJSON        json.RawMessage `db:"result_json"          json:"result_json,omitempty"`
	Error             *string         `db:"error"                json:"error,omitempty"`
	CreatedAt         time.Time       `db:"created_at"           json:"created_at"`
}

// WorkflowExecutionLog is a single stdout/stderr/result line from an execution.
type WorkflowExecutionLog struct {
	ID          int64           `db:"id"           json:"id"`
	ExecutionID string          `db:"execution_id" json:"execution_id"`
	SequenceNum int64           `db:"sequence_num" json:"sequence_num"`
	BlockID     *string         `db:"block_id"     json:"block_id,omitempty"`
	Level       string          `db:"level"        json:"level"`
	Message     string          `db:"message"      json:"message"`
	Payload     json.RawMessage `db:"payload"      json:"payload,omitempty"`
	CreatedAt   time.Time       `db:"created_at"   json:"created_at"`
}

// ── Deployments ───────────────────────────────────────────────────────────────

// WorkflowDeployment links a WorkflowVersion to an Edge device.
type WorkflowDeployment struct {
	ID                string          `db:"id"                  json:"id"`
	ProjectID         string          `db:"project_id"          json:"project_id"`
	WorkflowVersionID string          `db:"workflow_version_id" json:"workflow_version_id"`
	EdgeID            string          `db:"edge_id"             json:"edge_id"`
	ModelVersionID    *string         `db:"model_version_id"    json:"model_version_id,omitempty"`
	DesiredRevision   int             `db:"desired_revision"    json:"desired_revision"`
	DeployedRevision  int             `db:"deployed_revision"   json:"deployed_revision"`
	Status            string          `db:"status"              json:"status"` // pending|deploying|deployed|running|stopped|failed|offline|remove_pending|removed
	InstallProgress   int             `db:"install_progress"    json:"install_progress,omitempty"`
	InstallMessage    *string         `db:"install_message"     json:"install_message,omitempty"`
	ConfigOverrides   json.RawMessage `db:"config_overrides"    json:"config_overrides"`
	SecretBindings    json.RawMessage `db:"secret_bindings"     json:"-"` // never sent in API responses
	DeployedAt        *time.Time      `db:"deployed_at"         json:"deployed_at,omitempty"`
	LastHeartbeatAt   *time.Time      `db:"last_heartbeat_at"   json:"last_heartbeat_at,omitempty"`
	LastError         *string         `db:"last_error"          json:"last_error,omitempty"`
	CreatedBy         string          `db:"created_by"          json:"created_by"`
	CreatedAt         time.Time       `db:"created_at"          json:"created_at"`
	UpdatedAt         time.Time       `db:"updated_at"          json:"updated_at"`
}

// ── Runtime / Dependencies ────────────────────────────────────────────────────

// RuntimePackage is a Python package entry in a workflow's runtime section or lock.
type RuntimePackage struct {
	Name       string `json:"name"`
	Version    string `json:"version"`               // exact in lock; exact or constraint in draft
	Source     string `json:"source"`                // base | tool | user
	RequiredBy string `json:"required_by,omitempty"` // node_id when source=tool
}

// RuntimePackageConstraint is a tool type's declared Python package dependency.
type RuntimePackageConstraint struct {
	Name              string `json:"name"`
	VersionConstraint string `json:"version_constraint"`
}

// RuntimeLock is the immutable resolved package manifest stored per version.
type RuntimeLock struct {
	PythonVersion string           `json:"python_version"`
	Packages      []RuntimePackage `json:"packages"`
	RuntimeHash   string           `json:"runtime_hash"`
}

// ResolveConflict describes an irreconcilable version conflict.
type ResolveConflict struct {
	Package      string   `json:"package"`
	Requirements []string `json:"requirements"`
	RequiredBy   []string `json:"required_by"`
}

// ResolveRuntimeResult is returned by the resolve-runtime endpoint.
type ResolveRuntimeResult struct {
	Valid     bool              `json:"valid"`
	Packages  []RuntimePackage  `json:"packages"`
	Conflicts []ResolveConflict `json:"conflicts"`
	Warnings  []string          `json:"warnings"`
}

// ── Tool Registry (static — no DB table) ──────────────────────────────────────

// ToolRuntime declares the Python packages a tool type requires at runtime.
type ToolRuntime struct {
	Packages []RuntimePackageConstraint `json:"packages,omitempty"`
}

// ToolManifest describes a Tool type available in the workflow editor palette.
type ToolManifest struct {
	Type         string          `json:"type"`
	Name         string          `json:"name"`
	Category     string          `json:"category"`
	Version      int             `json:"version"`
	Icon         string          `json:"icon"`
	ConfigSchema json.RawMessage `json:"config_schema"`
	Functions    []ToolFunction  `json:"functions"`
	Runtime      ToolRuntime     `json:"runtime"`
}

// ToolFunction is a callable operation exposed by a Tool.
type ToolFunction struct {
	Name      string `json:"name"`
	Label     string `json:"label"`
	Signature string `json:"signature"`
	Snippet   string `json:"snippet"`
}

// WorkflowRuntime is a deduped Python environment record identified by its lock hash.
// One record exists per unique runtime_hash regardless of how many workflows use it.
type WorkflowRuntime struct {
	ID            string          `db:"id"             json:"id"`
	RuntimeHash   string          `db:"runtime_hash"   json:"runtime_hash"`
	PythonVersion string          `db:"python_version" json:"python_version"`
	Platform      string          `db:"platform"       json:"platform"`
	LockJSON      json.RawMessage `db:"lock_json"      json:"lock_json"`
	Status        string          `db:"status"         json:"status"` // pending|ready|failed
	Error         *string         `db:"error"          json:"error,omitempty"`
	CreatedAt     time.Time       `db:"created_at"     json:"created_at"`
	UpdatedAt     time.Time       `db:"updated_at"     json:"updated_at"`
}

// WorkflowRuntimeInstallation tracks a per-edge pip-install task for a WorkflowRuntime.
type WorkflowRuntimeInstallation struct {
	ID        string    `db:"id"         json:"id"`
	RuntimeID string    `db:"runtime_id" json:"runtime_id"`
	EdgeID    string    `db:"edge_id"    json:"edge_id"`
	Status    string    `db:"status"     json:"status"` // queued|resolving|downloading|installing|ready|failed
	Progress  int       `db:"progress"   json:"progress"`
	Message   *string   `db:"message"    json:"message,omitempty"`
	Error     *string   `db:"error"      json:"error,omitempty"`
	CreatedAt time.Time `db:"created_at" json:"created_at"`
	UpdatedAt time.Time `db:"updated_at" json:"updated_at"`
}

// ── Runtime Artifact ──────────────────────────────────────────────────────────

// WorkflowRuntimeArtifact is a built Python environment bundle stored in object storage.
type WorkflowRuntimeArtifact struct {
	ID            string          `db:"id"             json:"id"`
	RuntimeHash   string          `db:"runtime_hash"   json:"runtime_hash"`
	PythonVersion string          `db:"python_version" json:"python_version"`
	Platform      string          `db:"platform"       json:"platform"`
	LockJSON      json.RawMessage `db:"lock_json"      json:"lock_json"`
	StorageKey    *string         `db:"storage_key"    json:"storage_key,omitempty"`
	Checksum      *string         `db:"checksum"       json:"checksum,omitempty"`
	Status        string          `db:"status"         json:"status"` // pending|building|ready|failed
	Error         *string         `db:"error"          json:"error,omitempty"`
	CreatedAt     time.Time       `db:"created_at"     json:"created_at"`
	UpdatedAt     time.Time       `db:"updated_at"     json:"updated_at"`
}

// ── Constants ─────────────────────────────────────────────────────────────────

const (
	WorkflowStatusDraft    = "draft"
	WorkflowStatusActive   = "active"
	WorkflowStatusArchived = "archived"

	SessionStatusStarting = "starting"
	SessionStatusReady    = "ready"
	SessionStatusRunning  = "running"
	SessionStatusStopping = "stopping"
	SessionStatusStopped  = "stopped"
	SessionStatusFailed   = "failed"
	SessionStatusExpired  = "expired"

	ExecTypeBlock    = "block"
	ExecTypeRunAll   = "run_all"
	ExecTypeDeployed = "deployed"

	ExecStatusQueued    = "queued"
	ExecStatusRunning   = "running"
	ExecStatusCompleted = "completed"
	ExecStatusFailed    = "failed"
	ExecStatusCancelled = "cancelled"
	ExecStatusTimeout   = "timeout"

	DeployStatusPending         = "pending"
	DeployStatusDeploying       = "deploying"
	DeployStatusDeployed        = "deployed"
	DeployStatusRunning         = "running"
	DeployStatusStopped         = "stopped"
	DeployStatusFailed          = "failed"
	DeployStatusOffline         = "offline"
	DeployStatusRemovePending   = "remove_pending"
	DeployStatusRemoved         = "removed"
	DeployStatusBuildingRuntime = "building_runtime"
	DeployStatusDownloading     = "downloading"
	DeployStatusInstalling      = "installing"
	DeployStatusStarting        = "starting"

	RuntimeStatusPending = "pending"
	RuntimeStatusReady   = "ready"
	RuntimeStatusFailed  = "failed"

	InstallStatusQueued      = "queued"
	InstallStatusResolving   = "resolving"
	InstallStatusDownloading = "downloading"
	InstallStatusInstalling  = "installing"
	InstallStatusReady       = "ready"
	InstallStatusFailed      = "failed"
)
