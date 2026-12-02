package edge

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

var (
	ErrNotFound          = errors.New("edge not found")
	ErrCameraNotFound    = errors.New("camera not found")
	ErrUnauthorized      = errors.New("invalid edge token")
	ErrAccessDisabled    = errors.New("edge access disabled")
	ErrInvalidAccess     = errors.New("invalid edge access status")
	ErrInvalidName       = errors.New("edge name must be 1-100 characters without control characters")
	ErrActiveDeployments = errors.New("edge has active deployments")
	// ErrBoundWorkflow: a live workflow belongs to the Edge (one Edge, one workflow), so the Edge
	// cannot leave its project or be deleted until that workflow is deleted or archived.
	ErrBoundWorkflow = errors.New("edge has a workflow")
)

// OfflineAfter — edge ที่ไม่ส่ง heartbeat เกินนี้ถือว่า offline
const OfflineAfter = 90 * time.Second

type UseCase struct {
	repo repository.EdgeRepository
}

func New(repo repository.EdgeRepository) *UseCase {
	return &UseCase{repo: repo}
}

// Register สร้าง edge ใหม่ คืน plaintext token ครั้งเดียว
func (uc *UseCase) Register(ctx context.Context, projectID, name, deviceType string) (*domain.Edge, string, error) {
	token, hash, err := generateToken()
	if err != nil {
		return nil, "", err
	}
	e := &domain.Edge{
		ProjectID:    optionalProjectID(projectID),
		EdgeKey:      generateKey(),
		Name:         name,
		DeviceType:   deviceType,
		APITokenHash: hash,
		Status:       domain.EdgeStatusOffline,
		AccessStatus: domain.EdgeAccessActive,
	}
	if err := uc.repo.CreateEdge(ctx, e); err != nil {
		return nil, "", err
	}
	return e, token, nil
}

// Heartbeat บันทึก heartbeat จาก edge คืน model ล่าสุด (ถ้ามี)
func (uc *UseCase) Heartbeat(ctx context.Context, tokenHash, ip string, payload domain.HeartbeatPayload) (*domain.Edge, error) {
	e, err := uc.repo.GetEdgeByTokenHash(ctx, tokenHash)
	if err != nil {
		return nil, err
	}
	if e == nil {
		return nil, ErrUnauthorized
	}
	if e.AccessStatus == domain.EdgeAccessDisabled {
		return nil, ErrAccessDisabled
	}

	meta, err := json.Marshal(map[string]any{
		"hostname": payload.Hostname, "capabilities": payload.Capabilities,
		"resources": payload.Resources, "runtime": payload.Runtime,
		"tool_health": payload.ToolHealth, "storage": payload.Storage,
		"cameras": payload.Cameras, "hardware": payload.Hardware.Sanitized(),
		"update_status": payload.Update.Sanitized(),
	})
	if err != nil {
		return nil, err
	}
	if err := uc.repo.UpdateEdgeHeartbeat(ctx, e.ID, meta, ip, payload.Platform, payload.AppVersion, payload.DeviceType); err != nil {
		return nil, err
	}
	if err := uc.repo.UpdateEdgeStatus(ctx, e.ID, domain.EdgeStatusOnline); err != nil {
		return nil, err
	}

	// sync camera statuses (Upsert camera config reported by the Edge agent)
	for _, cs := range payload.Cameras {
		cam, err := uc.repo.GetCameraByKey(ctx, e.ID, cs.CameraKey)
		now := time.Now()
		if err != nil {
			// Camera status is supplementary health data. Do not reject an
			// otherwise valid heartbeat when its camera lookup fails.
			continue
		}
		if cam == nil {
			// Repository not-found semantics are (nil, nil). Create the
			// heartbeat-bound camera so it becomes selectable by Workflows.
			newCam := &domain.Camera{
				EdgeID:         e.ID,
				CameraKey:      cs.CameraKey,
				RtspURL:        "",
				Enabled:        true,
				Status:         &cs.Status,
				LastSeenAt:     &now,
				LastVerifiedAt: &now,
			}
			_ = uc.repo.CreateCamera(ctx, newCam)
		} else {
			// Camera exists, update status, RTSP URL and last seen time
			cam.Status = &cs.Status
			if cs.Status == "connected" || cs.Status == "streaming" {
				cam.LastSeenAt = &now
			}
			_ = uc.repo.UpdateCamera(ctx, cam)
		}
	}

	e.Status = domain.EdgeStatusOnline
	return e, nil
}

// ListByProject คืน edge ทั้งหมดใน project พร้อม offline check
func (uc *UseCase) ListByProject(ctx context.Context, projectID string) ([]domain.Edge, error) {
	edges, err := uc.repo.ListEdges(ctx, projectID)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	for i, e := range edges {
		if e.LastHeartbeatAt != nil && now.Sub(*e.LastHeartbeatAt) > OfflineAfter {
			edges[i].Status = domain.EdgeStatusOffline
		}
	}
	return edges, nil
}

// ListAll คืน edge ทุกตัวในระบบ (สำหรับ admin dashboard)
func (uc *UseCase) ListAll(ctx context.Context, limit int) ([]domain.Edge, error) {
	edges, err := uc.repo.ListAllEdges(ctx, limit)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	for i, e := range edges {
		if e.LastHeartbeatAt != nil && now.Sub(*e.LastHeartbeatAt) > OfflineAfter {
			edges[i].Status = domain.EdgeStatusOffline
		}
	}
	return edges, nil
}

// RegisterWithKey creates a new edge using a caller-supplied edge_key (or auto-generates one).
func (uc *UseCase) RegisterWithKey(ctx context.Context, projectID, edgeKey, name, deviceType string) (*domain.Edge, string, error) {
	return uc.RegisterInventory(ctx, projectID, edgeKey, name, "", "", deviceType)
}

func (uc *UseCase) RegisterInventory(ctx context.Context, projectID, edgeKey, name, edgeModel, serialNumber, deviceType string) (*domain.Edge, string, error) {
	token, hash, err := generateToken()
	if err != nil {
		return nil, "", err
	}
	if edgeKey == "" {
		edgeKey = generateKey()
	}
	e := &domain.Edge{
		ProjectID:    optionalProjectID(projectID),
		EdgeKey:      edgeKey,
		Name:         name,
		EdgeModel:    edgeModel,
		SerialNumber: optionalProjectID(serialNumber),
		DeviceType:   deviceType,
		APITokenHash: hash,
		Status:       domain.EdgeStatusOffline,
		AccessStatus: domain.EdgeAccessActive,
	}
	if err := uc.repo.CreateEdge(ctx, e); err != nil {
		return nil, "", err
	}
	return e, token, nil
}

// GetByID fetches a single edge by its UUID.
func (uc *UseCase) GetByID(ctx context.Context, id string) (*domain.Edge, error) {
	e, err := uc.repo.GetEdgeByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if e == nil {
		return nil, ErrNotFound
	}
	return e, nil
}

// GetByKey fetches a single edge by its edge_key.
func (uc *UseCase) GetByKey(ctx context.Context, edgeKey string) (*domain.Edge, error) {
	e, err := uc.repo.GetEdgeByKey(ctx, edgeKey)
	if err != nil {
		return nil, err
	}
	if e == nil {
		return nil, ErrNotFound
	}
	return e, nil
}

// DeleteByKey soft-deletes an edge by edge_key.
func (uc *UseCase) DeleteByKey(ctx context.Context, edgeKey string) error {
	e, err := uc.repo.GetEdgeByKey(ctx, edgeKey)
	if err != nil {
		return err
	}
	if e == nil {
		return ErrNotFound
	}
	if err := uc.ensureNotBusy(ctx, e.ID); err != nil {
		return err
	}
	return uc.repo.DeleteEdge(ctx, e.ID)
}

// RotateToken generates a new token for an edge, returns (edge, plaintext token).
func (uc *UseCase) RotateToken(ctx context.Context, edgeKey string) (*domain.Edge, string, error) {
	e, err := uc.repo.GetEdgeByKey(ctx, edgeKey)
	if err != nil {
		return nil, "", err
	}
	if e == nil {
		return nil, "", ErrNotFound
	}
	token, hash, err := generateToken()
	if err != nil {
		return nil, "", err
	}
	if err := uc.repo.UpdateEdgeToken(ctx, e.ID, hash); err != nil {
		return nil, "", err
	}
	return e, token, nil
}

// ensureNotBusy refuses a change that would pull the Edge out from under its project: a deployment
// that is still running, or a live workflow that belongs to it.
func (uc *UseCase) ensureNotBusy(ctx context.Context, edgeID string) error {
	active, err := uc.repo.HasActiveEdgeDeployments(ctx, edgeID)
	if err != nil {
		return err
	}
	if active {
		return ErrActiveDeployments
	}
	bound, err := uc.repo.HasLiveWorkflow(ctx, edgeID)
	if err != nil {
		return err
	}
	if bound {
		return ErrBoundWorkflow
	}
	return nil
}

// AssignToProject binds a registry-owned Edge to one project. Reassignment is
// explicit and replaces the previous binding atomically.
func (uc *UseCase) AssignToProject(ctx context.Context, edgeKey, projectID, assignedBy string) (*domain.Edge, error) {
	e, err := uc.GetByKey(ctx, edgeKey)
	if err != nil {
		return nil, err
	}
	if e.AssignedProjectID() != "" && e.AssignedProjectID() != projectID {
		if err := uc.ensureNotBusy(ctx, e.ID); err != nil {
			return nil, err
		}
	}
	if err := uc.repo.AssignEdgeToProject(ctx, e.ID, projectID, assignedBy); err != nil {
		return nil, err
	}
	e.ProjectID = optionalProjectID(projectID)
	now := time.Now()
	e.AssignedBy = optionalProjectID(assignedBy)
	e.AssignedAt = &now
	return e, nil
}

func (uc *UseCase) UnassignFromProject(ctx context.Context, edgeKey string) (*domain.Edge, error) {
	e, err := uc.GetByKey(ctx, edgeKey)
	if err != nil {
		return nil, err
	}
	if err := uc.ensureNotBusy(ctx, e.ID); err != nil {
		return nil, err
	}
	if err := uc.repo.UnassignEdgeFromProject(ctx, e.ID); err != nil {
		return nil, err
	}
	e.ProjectID = nil
	e.AssignedBy = nil
	e.AssignedAt = nil
	return e, nil
}

func (uc *UseCase) SetAccess(ctx context.Context, edgeKey, accessStatus string) (*domain.Edge, error) {
	if accessStatus != domain.EdgeAccessActive && accessStatus != domain.EdgeAccessDisabled {
		return nil, ErrInvalidAccess
	}
	e, err := uc.GetByKey(ctx, edgeKey)
	if err != nil {
		return nil, err
	}
	if err := uc.repo.UpdateEdgeAccess(ctx, e.ID, accessStatus); err != nil {
		return nil, err
	}
	e.AccessStatus = accessStatus
	if accessStatus == domain.EdgeAccessDisabled {
		e.Status = domain.EdgeStatusOffline
	}
	return e, nil
}

// MaxNameLength bounds an Edge display name in characters.
const MaxNameLength = 100

// Rename changes an Edge's display name. edge_key is the identity (heartbeat, token, URLs,
// deployments) and is never touched here.
func (uc *UseCase) Rename(ctx context.Context, edgeKey, name string) (*domain.Edge, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > MaxNameLength {
		return nil, ErrInvalidName
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return nil, ErrInvalidName
		}
	}
	e, err := uc.GetByKey(ctx, edgeKey)
	if err != nil {
		return nil, err
	}
	if err := uc.repo.UpdateEdgeName(ctx, e.ID, name); err != nil {
		return nil, err
	}
	e.Name = name
	return e, nil
}

// ListAllWithDetails returns all edges with their cameras and project names (admin use).
func (uc *UseCase) ListAllWithDetails(ctx context.Context, limit int) ([]domain.EdgeWithCameras, error) {
	results, err := uc.repo.ListAllEdgesWithDetails(ctx, limit)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	for i, item := range results {
		if item.LastHeartbeatAt != nil && now.Sub(*item.LastHeartbeatAt) > OfflineAfter {
			results[i].Status = domain.EdgeStatusOffline
		}
	}
	return results, nil
}

// GetCamera fetches a single camera by ID.
func (uc *UseCase) GetCamera(ctx context.Context, id string) (*domain.Camera, error) {
	c, err := uc.repo.GetCameraByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if c == nil {
		return nil, ErrCameraNotFound
	}
	return c, nil
}

// ListCameras returns every non-deleted camera registered under edgeID.
func (uc *UseCase) ListCameras(ctx context.Context, edgeID string) ([]domain.Camera, error) {
	return uc.repo.ListCameras(ctx, edgeID)
}

func (uc *UseCase) ValidateToken(ctx context.Context, plainToken string) (*domain.Edge, error) {
	hash := hashToken(plainToken)
	e, err := uc.repo.GetEdgeByTokenHash(ctx, hash)
	if err != nil {
		return nil, err
	}
	if e == nil {
		return nil, ErrUnauthorized
	}
	if e.AccessStatus == domain.EdgeAccessDisabled {
		return nil, ErrAccessDisabled
	}
	return e, nil
}

func generateToken() (plaintext, hash string, err error) {
	b := make([]byte, 32)
	if _, err = rand.Read(b); err != nil {
		return
	}
	plaintext = hex.EncodeToString(b)
	hash = hashToken(plaintext)
	return
}

func hashToken(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

func generateKey() string {
	b := make([]byte, 6)
	rand.Read(b)
	return "edge-" + hex.EncodeToString(b)
}

func optionalProjectID(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}
