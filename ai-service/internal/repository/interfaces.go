package repository

import (
	"ai-service/internal/domain"
	"context"
	"time"
)

// PackageRepository manages the Python package allowlist and install settings.
type PackageRepository interface {
	ListPackages(ctx context.Context) ([]domain.PythonPackage, error)
	GetPackage(ctx context.Context, name string) (*domain.PythonPackage, error)
	UpsertPackage(ctx context.Context, pkg *domain.PythonPackage) error
	DeletePackage(ctx context.Context, name string) error
	// AllowlistMap returns a map[normName]allowed for all registry entries.
	AllowlistMap(ctx context.Context) (map[string]bool, error)
	GetSettings(ctx context.Context) (map[string]string, error)
	UpsertSetting(ctx context.Context, key, value, updatedBy string) error

	// Admin-uploaded wheel files, served via the internal PEP 503 simple index.
	ListPackageFiles(ctx context.Context, packageName string) ([]domain.PythonPackageFile, error)
	// ListPackagesWithFiles returns the distinct package names that have at
	// least one uploaded file — feeds the simple index root page.
	ListPackagesWithFiles(ctx context.Context) ([]string, error)
	CreatePackageFile(ctx context.Context, f *domain.PythonPackageFile) error
	GetPackageFile(ctx context.Context, id string) (*domain.PythonPackageFile, error)
	DeletePackageFile(ctx context.Context, id string) error
}

// DepartmentRepository handles the departments master list.
type DepartmentRepository interface {
	Create(ctx context.Context, d *domain.Department) error
	List(ctx context.Context) ([]domain.Department, error)
	GetByID(ctx context.Context, id string) (*domain.Department, error)
	Delete(ctx context.Context, id string) error
}

// AuthRepository handles users and refresh tokens.
type AuthRepository interface {
	GetUserByEmployeeID(ctx context.Context, employeeID string) (*domain.User, error)
	GetUserByID(ctx context.Context, id string) (*domain.User, error)
	// GetUserBySSOSubject returns the user bound to an OIDC subject (any active state), or nil.
	GetUserBySSOSubject(ctx context.Context, subject string) (*domain.User, error)
	// BindSSOSubject sets users.sso_subject only while it is still NULL and reports whether it did.
	// It never overwrites an existing binding; a subject already bound to someone else is an error.
	BindSSOSubject(ctx context.Context, userID, subject string) (bool, error)
	ListUsers(ctx context.Context, limit, offset int) ([]domain.User, int, error)
	CreateUser(ctx context.Context, u *domain.User) error
	UpdateUser(ctx context.Context, u *domain.User) error
	DeactivateUser(ctx context.Context, id string) error
	RecordLoginFailure(ctx context.Context, userID string) error
	ResetLoginFailures(ctx context.Context, userID string) error

	SaveRefreshToken(ctx context.Context, userID, tokenHash string, ttlSeconds int) error
	GetRefreshToken(ctx context.Context, tokenHash string) (userID string, err error)
	RevokeRefreshToken(ctx context.Context, tokenHash string) error
	CountAdmins(ctx context.Context) (int, error)
}

// ProjectRepository handles projects and members.
type ProjectRepository interface {
	Create(ctx context.Context, p *domain.Project) error
	GetByID(ctx context.Context, id string) (*domain.Project, error)
	GetByKey(ctx context.Context, key string) (*domain.Project, error)
	// List returns projects visible to the caller.
	// isAdmin=true → all projects; otherwise filter by membership only.
	// deptID="" → no department filter.
	List(ctx context.Context, userID string, isAdmin bool, status, deptID string, limit, offset int) ([]domain.Project, int, error)
	Update(ctx context.Context, p *domain.Project) error
	Delete(ctx context.Context, id string) error

	AddMember(ctx context.Context, m *domain.ProjectMember) error
	GetMember(ctx context.Context, projectID, userID string) (*domain.ProjectMember, error)
	ListMembers(ctx context.Context, projectID string) ([]domain.ProjectMember, error)
	// CountOwners counts owner rows directly from project_members, independent
	// of whether each owner's user row still resolves in `users`.
	CountOwners(ctx context.Context, projectID string) (int, error)
	UpdateMemberRole(ctx context.Context, projectID, userID, role string) error
	RemoveMember(ctx context.Context, projectID, userID string) error
	GetUserIDByEmployeeID(ctx context.Context, employeeID string) (string, error)
}

// EventRepository stores governed Workflow Event metadata and optional payloads.
type EventRepository interface {
	InsertEvent(ctx context.Context, event *domain.WorkflowEvent, expiresAt *time.Time) (created bool, err error)
	GetEvent(ctx context.Context, eventID string) (*domain.WorkflowEvent, error)
	ListEvents(ctx context.Context, projectID, eventType, cameraKey, edgeKey string, limit, offset int) ([]domain.WorkflowEvent, int, error)
	// ListEventTypeSummaries powers the schema catalog: one row per distinct
	// (event_type, schema_version, workflow_version_id) that has actually
	// been ingested for the project.
	ListEventTypeSummaries(ctx context.Context, projectID string) ([]domain.EventTypeSummary, error)
	// PurgeExpiredEvents deletes every retained-payload Event whose
	// expires_at has passed. Events with a nil expires_at (none-mode,
	// never persisted a payload) are never touched.
	PurgeExpiredEvents(ctx context.Context) (int64, error)
	// ListExpiredEvidence returns up to limit evidence rows (with their storage
	// keys) that belong to Events already past expires_at, so the retention
	// sweeper can delete the stored objects before the Events are purged.
	ListExpiredEvidence(ctx context.Context, limit int) ([]domain.EventEvidence, error)
	// DeleteEventEvidence removes evidence rows by id once their objects are gone.
	DeleteEventEvidence(ctx context.Context, ids []string) error
	UpsertEventEvidence(ctx context.Context, evidence *domain.EventEvidence) error
	ListEventEvidence(ctx context.Context, eventID string) ([]domain.EventEvidence, error)
	QueryEventAnalytics(ctx context.Context, projectID string, query domain.EventAnalyticsQuery) ([]domain.EventAnalyticsPoint, error)
}

type DashboardRepository interface {
	CreateDashboard(ctx context.Context, dashboard *domain.ProjectDashboard) error
	GetDashboard(ctx context.Context, projectID, id string) (*domain.ProjectDashboard, error)
	ListDashboards(ctx context.Context, projectID string) ([]domain.ProjectDashboard, error)
	UpdateDashboard(ctx context.Context, dashboard *domain.ProjectDashboard) error
	DeleteDashboard(ctx context.Context, projectID, id string) error
}

// EdgeRepository handles edge nodes and cameras.
type EdgeUpdateRepository interface {
	CreateEdgeRelease(context.Context, *domain.EdgeRelease) error
	ListEdgeReleases(context.Context) ([]domain.EdgeRelease, error)
	GetEdgeRelease(context.Context, string) (*domain.EdgeRelease, error)
	GetEdgeUpdatePolicy(context.Context, string) (string, error)
	SetEdgeUpdatePolicy(context.Context, string, string, string) error
	CreateEdgeUpdateJob(context.Context, *domain.EdgeUpdateJob) error
	ListEdgeUpdateJobs(context.Context, string) ([]domain.EdgeUpdateJob, error)
	ReportEdgeUpdate(context.Context, string, domain.EdgeUpdateReport) error
}

type EdgeRepository interface {
	CreateEdge(ctx context.Context, e *domain.Edge) error
	GetEdgeByID(ctx context.Context, id string) (*domain.Edge, error)
	GetEdgeByKey(ctx context.Context, key string) (*domain.Edge, error)
	GetEdgeByTokenHash(ctx context.Context, hash string) (*domain.Edge, error)
	ListEdges(ctx context.Context, projectID string) ([]domain.Edge, error)
	ListAllEdges(ctx context.Context, limit int) ([]domain.Edge, error)
	ListAllEdgesWithDetails(ctx context.Context, limit int) ([]domain.EdgeWithCameras, error)
	UpdateEdgeHeartbeat(ctx context.Context, id string, meta []byte, ip, platform, appVersion, deviceType string) error
	UpdateEdgeStatus(ctx context.Context, id, status string) error
	UpdateEdgeToken(ctx context.Context, id, tokenHash string) error
	AssignEdgeToProject(ctx context.Context, id, projectID, assignedBy string) error
	UnassignEdgeFromProject(ctx context.Context, id string) error
	UpdateEdgeAccess(ctx context.Context, id, accessStatus string) error
	// UpdateEdgeName changes only the display name; edge_key, token and assignment are untouched.
	UpdateEdgeName(ctx context.Context, id, name string) error
	HasActiveEdgeDeployments(ctx context.Context, id string) (bool, error)
	// HasLiveWorkflow reports whether a non-archived workflow belongs to the Edge.
	HasLiveWorkflow(ctx context.Context, id string) (bool, error)
	DeleteEdge(ctx context.Context, id string) error

	CreateCamera(ctx context.Context, c *domain.Camera) error
	GetCameraByID(ctx context.Context, id string) (*domain.Camera, error)
	GetCameraByKey(ctx context.Context, edgeID, cameraKey string) (*domain.Camera, error)
	ListCameras(ctx context.Context, edgeID string) ([]domain.Camera, error)
	UpdateCamera(ctx context.Context, c *domain.Camera) error
	UpdateCameraStatus(ctx context.Context, id, status string) error
	DeleteCamera(ctx context.Context, id string) error
}

// CaptureRequestRepository handles Edge-initiated camera capture jobs.
type CaptureRequestRepository interface {
	Create(ctx context.Context, cr *domain.CaptureRequest) error
	GetByID(ctx context.Context, id string) (*domain.CaptureRequest, error)
	// ClaimNextPending atomically claims the oldest unexpired pending request
	// for edgeID and marks it in_progress, or returns nil if none is pending.
	ClaimNextPending(ctx context.Context, edgeID string, now time.Time) (*domain.CaptureRequest, error)
	MarkSucceededImage(ctx context.Context, id, imageID string) error
	MarkSucceededSnapshot(ctx context.Context, id, storageKey string) error
	MarkFailed(ctx context.Context, id, code, message string) error
	// MarkTimeoutIfExpired flips a still-pending/in_progress row past
	// expiresAt to timeout and returns the updated row; returns the row
	// unchanged if it wasn't eligible.
	MarkTimeoutIfExpired(ctx context.Context, id string, now time.Time) (*domain.CaptureRequest, error)
}

// ExportImage is used for dataset export sent to the training worker.
type ExportImage struct {
	ID            string `db:"id"`
	StorageKey    string `db:"storage_key"`
	StorageBucket string `db:"storage_bucket"`
	Width         *int   `db:"width"`
	Height        *int   `db:"height"`
	DownloadURL   string // filled in by usecase after generating presigned URL
}

// ExportAnnotation is used for dataset export sent to the training worker.
type ExportAnnotation struct {
	ID           string  `db:"id"`
	ImageID      string  `db:"image_id"`
	LabelID      *string `db:"label_id"`
	BBoxBytes    []byte  `db:"bbox"`
	PolygonBytes []byte  `db:"polygon"`
}

// MediaRepository handles datasets, images, labels, and annotations.
type MediaRepository interface {
	CreateDataset(ctx context.Context, d *domain.Dataset) error
	GetDatasetByID(ctx context.Context, id string) (*domain.Dataset, error)
	ListDatasets(ctx context.Context, projectID string) ([]domain.Dataset, error)
	DeleteDataset(ctx context.Context, id string) error

	CreateLabel(ctx context.Context, l *domain.Label) error
	ListLabels(ctx context.Context, projectID string) ([]domain.Label, error)
	UpdateLabel(ctx context.Context, l *domain.Label) error
	DeleteLabel(ctx context.Context, id string) error

	CreateImage(ctx context.Context, img *domain.Image) error
	GetImageByID(ctx context.Context, id string) (*domain.Image, error)
	ListImages(ctx context.Context, datasetID string, limit, offset int) ([]domain.ImageWithCount, int, error)
	DeleteImage(ctx context.Context, id string) error
	CountImagesByDataset(ctx context.Context, datasetIDs []string) (map[string]int, error)
	// DatasetLabelStats counts a dataset's images, labeled images, and annotations per label.
	DatasetLabelStats(ctx context.Context, datasetID string) (*domain.DatasetLabelStats, error)

	CreateAnnotation(ctx context.Context, a *domain.Annotation) error
	ListAnnotations(ctx context.Context, imageID string) ([]domain.Annotation, error)
	ListAnnotationsByJobID(ctx context.Context, jobID string) ([]domain.Annotation, error)
	UpdateAnnotation(ctx context.Context, a *domain.Annotation) error
	DeleteAnnotation(ctx context.Context, id string) error
	DeleteAnnotationsByImage(ctx context.Context, imageID string) error
	ReplaceAnnotations(ctx context.Context, imageID string, annotations []*domain.Annotation) error
	// CreateImageFromEvent inserts the image and its provenance row in one transaction. When the
	// same (dataset, event, evidence) was imported before it inserts nothing and returns
	// existing=true with the earlier image's id in img.ID.
	CreateImageFromEvent(ctx context.Context, img *domain.Image, src *domain.ImageEventSource) (existing bool, err error)
	// ExportDatasetImages returns all images in a dataset for export.
	ExportDatasetImages(ctx context.Context, datasetID string) ([]ExportImage, error)
	// ExportDatasetAnnotations returns all annotations in a dataset for export.
	ExportDatasetAnnotations(ctx context.Context, datasetID string) ([]ExportAnnotation, error)
}

// SettingsRepository stores the platform settings an administrator edits at runtime. Every write
// also appends an audit row in the same transaction.
type SettingsRepository interface {
	ListSettings(ctx context.Context) ([]domain.Setting, error)
	UpsertSetting(ctx context.Context, setting domain.Setting, audit domain.SettingAudit) error
	DeleteSetting(ctx context.Context, audit domain.SettingAudit) error
}

// HostRepository reads platform host metrics from the hypervisor (read-only).
type HostRepository interface {
	// ListHosts returns the hypervisor node(s) and every non-template VM. VM disk
	// fields are left nil; use GuestRootDisk for them.
	ListHosts(ctx context.Context) ([]domain.HostMetrics, error)
	// GuestRootDisk returns the VM root filesystem usage via its guest agent.
	GuestRootDisk(ctx context.Context, node string, vmid int) (*domain.DiskUsage, error)
	// GuestIPv4s returns the VM's IPv4 addresses via its guest agent.
	GuestIPv4s(ctx context.Context, node string, vmid int) ([]string, error)
}

// HostExporterRepository scrapes a host's node-exporter. addr is host:port and
// must already be checked against the configured allowlist.
type HostExporterRepository interface {
	Scrape(ctx context.Context, addr string) (*domain.ExporterSample, error)
}

// ModelRepository handles workers, training jobs, and model versions.
type ModelRepository interface {
	RegisterWorker(ctx context.Context, w *domain.Worker) error
	GetWorkerByKey(ctx context.Context, key string) (*domain.Worker, error)
	UpdateWorkerHeartbeat(ctx context.Context, id, status string) error
	ListWorkers(ctx context.Context) ([]domain.Worker, error)
	DeleteWorker(ctx context.Context, id string) error

	CreateJob(ctx context.Context, j *domain.TrainingJob) error
	GetJobByID(ctx context.Context, id string) (*domain.TrainingJob, error)
	ListJobs(ctx context.Context, projectID string, status string) ([]domain.TrainingJob, error)
	// UpdateJobProgress records progress and renews the lease of a held job;
	// false when the job is no longer running/cancelling. Never changes status.
	UpdateJobProgress(ctx context.Context, id string, progress int, message string, metrics []byte, lease time.Duration) (bool, error)
	AssignWorker(ctx context.Context, jobID, workerID string) error
	// CompleteJob / FailJob only move non-terminal jobs; false = no-op.
	CompleteJob(ctx context.Context, id string, result []byte, metrics []byte) (bool, error)
	FailJob(ctx context.Context, id string, errMsg string) (bool, error)
	CancelJob(ctx context.Context, id string) error
	ListCancellingJobsForWorker(ctx context.Context, workerID string) ([]string, error)
	// ClaimNextJobs atomically claims up to maxJobs queued jobs for a worker
	// under a lease; requestID makes a retried pull replay its earlier claim.
	ClaimNextJobs(ctx context.Context, workerID, requestID string, jobTypes []string, maxJobs int, lease time.Duration) ([]domain.TrainingJob, error)
	RenewJobLeases(ctx context.Context, workerID string, jobIDs []string, all bool, lease time.Duration) error
	ListExpiredJobLeases(ctx context.Context, limit int) ([]domain.TrainingJob, error)
	RequeueExpiredJob(ctx context.Context, id, message string) (bool, error)
	CloseExpiredJob(ctx context.Context, id, errMsg string) (bool, error)
	// CompleteJobWithVersion completes a held job and creates its model version
	// atomically (next version number per project); false = job not held.
	CompleteJobWithVersion(ctx context.Context, jobID string, result, metrics []byte, mv *domain.ModelVersion) (bool, error)

	CreateModelVersion(ctx context.Context, mv *domain.ModelVersion) error
	GetModelVersionByID(ctx context.Context, id string) (*domain.ModelVersion, error)
	ListModelVersions(ctx context.Context, projectID string) ([]domain.ModelVersion, error)

	InsertJobMetrics(ctx context.Context, jobID string, epoch int, metrics []byte) error
	ListJobMetrics(ctx context.Context, jobID string) ([]domain.JobMetricsEntry, error)

	ListPretrainedModels(ctx context.Context) ([]domain.PretrainedModel, error)
	GetPretrainedModelByID(ctx context.Context, id string) (*domain.PretrainedModel, error)
	CreatePretrainedModel(ctx context.Context, m *domain.PretrainedModel) error
}

// WorkflowRepository handles Python Tool Workflows, versions, sessions,
// executions, execution logs, and deployments.
type WorkflowRepository interface {
	// ── Workflows ──────────────────────────────────────────────────────────────
	CreateWorkflow(ctx context.Context, w *domain.Workflow) error
	GetWorkflowByKey(ctx context.Context, projectID, workflowKey string) (*domain.Workflow, error)
	GetWorkflowByID(ctx context.Context, id string) (*domain.Workflow, error)
	ListWorkflows(ctx context.Context, projectID string) ([]domain.Workflow, error)
	// SaveDraft is optimistic-locked on expectedUpdatedAt; returns ErrConflict if stale.
	SaveDraft(ctx context.Context, id string, draftJSON []byte, updatedBy string, expectedUpdatedAt time.Time) (newUpdatedAt time.Time, err error)
	UpdateWorkflowStatus(ctx context.Context, id, status, updatedBy string) error
	// SetWorkflowEdge changes the Edge of a workflow, or clears it (edgeID nil), and stores the draft
	// the caller rewrote for the new Edge in the same statement. Locked on expectedUpdatedAt
	// (ErrConflict when the draft changed meanwhile); ErrEdgeTaken when another live workflow holds the Edge.
	SetWorkflowEdge(ctx context.Context, id string, edgeID *string, draftJSON []byte, updatedBy string, expectedUpdatedAt time.Time) error
	// CountWorkflowDeployments counts the deployments of every version of a workflow:
	// live = any status except removed, total = all rows (a removed row still
	// references its version, and its Events, so it still blocks a hard delete).
	CountWorkflowDeployments(ctx context.Context, workflowID string) (live, total int, err error)
	// DeleteWorkflowIfUnused hard-deletes the workflow with its versions, sessions and
	// executions, but only while no deployment references any of its versions.
	// Returns false (and deletes nothing) when one does.
	DeleteWorkflowIfUnused(ctx context.Context, id string) (deleted bool, err error)

	// ── Versions ───────────────────────────────────────────────────────────────
	CreateWorkflowVersion(ctx context.Context, v *domain.WorkflowVersion) error
	GetWorkflowVersion(ctx context.Context, workflowID string, versionNum int) (*domain.WorkflowVersion, error)
	GetWorkflowVersionByID(ctx context.Context, id string) (*domain.WorkflowVersion, error)
	ListWorkflowVersions(ctx context.Context, workflowID string) ([]domain.WorkflowVersion, error)
	GetLatestVersionNum(ctx context.Context, workflowID string) (int, error)

	// ── Sessions ───────────────────────────────────────────────────────────────
	CreateSession(ctx context.Context, s *domain.WorkflowRuntimeSession) error
	GetSession(ctx context.Context, id string) (*domain.WorkflowRuntimeSession, error)
	UpdateSessionStatus(ctx context.Context, id, status string, runtimeID *string, lastError *string) error
	StopSession(ctx context.Context, id string) error

	// ── Executions ─────────────────────────────────────────────────────────────
	CreateExecution(ctx context.Context, e *domain.WorkflowExecution) error
	GetExecution(ctx context.Context, id string) (*domain.WorkflowExecution, error)
	UpdateExecution(ctx context.Context, id, status string, durationMs *int64, resultJSON []byte, errMsg *string) error

	// ── Logs ───────────────────────────────────────────────────────────────────
	InsertLog(ctx context.Context, l *domain.WorkflowExecutionLog) error
	ListLogs(ctx context.Context, executionID string) ([]domain.WorkflowExecutionLog, error)

	// ── Deployments ────────────────────────────────────────────────────────────
	CreateDeployment(ctx context.Context, d *domain.WorkflowDeployment) error
	GetDeployment(ctx context.Context, id string) (*domain.WorkflowDeployment, error)
	// GetDeploymentSecretBindings returns the deployment identity plus its
	// sealed secret_bindings — the only read that selects that column.
	GetDeploymentSecretBindings(ctx context.Context, id string) (*domain.WorkflowDeployment, error)
	ListDeployments(ctx context.Context, projectID string) ([]domain.WorkflowDeployment, error)
	// ListDeploymentsByEdge returns every non-removed deployment desired for
	// edgeID — includes stopped/remove_pending so the Edge can discover it
	// must tear something down, not just what should be running.
	ListDeploymentsByEdge(ctx context.Context, edgeID string) ([]domain.WorkflowDeployment, error)
	UpdateDeploymentStatus(ctx context.Context, id, status string, revision *int, deployedAt *time.Time, lastError *string) error
	BumpDesiredRevision(ctx context.Context, id string) (newRevision int, err error)
	RemoveDeployment(ctx context.Context, id string) error
	// ReportDeploymentProgress is called by the edge to report installation status.
	// deployedRevision is nil except on the "running" report, where the Edge
	// sends the DesiredRevision it just converged to.
	ReportDeploymentProgress(ctx context.Context, id, status string, progress int, message, errMsg string, deployedRevision *int) error
	// ListDeploymentIDsByEdgeAndRuntime finds every non-removed deployment on
	// edgeID whose published version resolves to runtimeID (workflow_runtimes.id)
	// — used to fan out a runtime install's progress to every deployment that
	// is waiting on it, since one shared runtime install can serve multiple
	// deployments with identical locked packages on the same Edge.
	ListDeploymentIDsByEdgeAndRuntime(ctx context.Context, edgeID, runtimeID string) ([]string, error)

	// ── Workflow Runtimes ─────────────────────────────────────────────────────
	// GetOrCreateRuntime upserts a workflow_runtimes record by runtime_hash.
	GetOrCreateRuntime(ctx context.Context, runtimeHash, pythonVersion, platform string, lockJSON []byte) (*domain.WorkflowRuntime, error)
	GetRuntimeByID(ctx context.Context, id string) (*domain.WorkflowRuntime, error)

	// ── Runtime Installations ─────────────────────────────────────────────────
	// CreateInstallation creates a new installation task; if one already exists for the
	// same (runtime_id, edge_id) pair and is in 'failed' state it is reset to 'queued'.
	CreateInstallation(ctx context.Context, inst *domain.WorkflowRuntimeInstallation) error
	GetInstallation(ctx context.Context, id string) (*domain.WorkflowRuntimeInstallation, error)
	GetInstallationByRuntimeEdge(ctx context.Context, runtimeID, edgeID string) (*domain.WorkflowRuntimeInstallation, error)
	UpdateInstallationProgress(ctx context.Context, id, status string, progress int, message, errMsg string) error
	// ClaimNextInstallation atomically picks the oldest queued job for an edge
	// and advances it to 'resolving' so no other caller can claim the same job.
	ClaimNextInstallation(ctx context.Context, edgeID string) (*domain.WorkflowRuntimeInstallation, error)
}
