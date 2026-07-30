package capture

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"ai-service/internal/rtspsafe"
	mediauc "ai-service/internal/usecase/media"
	"ai-service/pkg/storage"
	"bytes"
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"time"

	"github.com/google/uuid"
)

var (
	ErrNotFound         = errors.New("capture request not found")
	ErrForbidden        = errors.New("capture request does not belong to caller")
	ErrCameraDisabled   = errors.New("camera is disabled")
	ErrDatasetMismatch  = errors.New("dataset does not belong to the same project as the camera")
	ErrInvalidKind      = errors.New("invalid capture kind/dataset combination")
	ErrSnapshotTooLarge = errors.New("snapshot exceeds max allowed size")
	ErrDirectDisabled   = errors.New("direct RTSP capture is not enabled for this deployment")
	ErrInvalidRtspURL   = errors.New("rtsp_url is required and must be an rtsp(s):// URL")
)

type UseCase struct {
	repo             repository.CaptureRequestRepository
	mediaUC          *mediauc.UseCase
	storage          *storage.S3
	bucket           string
	hub              hub
	captureTimeout   time.Duration
	longPollWait     time.Duration
	maxSnapshotBytes int64
	now              func() time.Time

	// Direct (no-Edge) capture only. directEnabled is set by
	// EnableDirectCapture; CreateDirect refuses to run until then.
	directEnabled bool
	allowedCIDRs  []net.IPNet
	allowedPorts  map[string]bool
	ffmpegTimeout time.Duration
	directSem     chan struct{}
}

// hub is the minimal interface capture depends on (satisfied by *hub.CaptureHub);
// kept local to avoid an import cycle concern and to make the usecase testable
// without a real hub.
type hub interface {
	Subscribe(edgeID string) chan struct{}
	Unsubscribe(edgeID string, ch chan struct{})
	Notify(edgeID string)
}

func New(
	repo repository.CaptureRequestRepository,
	mediaUC *mediauc.UseCase,
	s3 *storage.S3,
	bucket string,
	h hub,
	captureTimeout, longPollWait time.Duration,
	maxSnapshotBytes int64,
) *UseCase {
	return &UseCase{
		repo:             repo,
		mediaUC:          mediaUC,
		storage:          s3,
		bucket:           bucket,
		hub:              h,
		captureTimeout:   captureTimeout,
		longPollWait:     longPollWait,
		maxSnapshotBytes: maxSnapshotBytes,
		now:              time.Now,
	}
}

// EnableDirectCapture wires the backend-direct (no-Edge) RTSP capture path.
// Not called from New so tests/deployments that don't need it can leave it
// permanently disabled (CreateDirect returns ErrDirectDisabled). Direct
// capture is further gated at request time by rtspsafe.CheckURL — an empty
// allowedCIDRs still leaves this "enabled" but every request will fail the
// network-policy check (secure-by-default).
func (uc *UseCase) EnableDirectCapture(
	allowedCIDRs []net.IPNet,
	allowedPorts map[string]bool,
	ffmpegTimeout time.Duration,
	maxConcurrent int,
) {
	uc.directEnabled = true
	uc.allowedCIDRs = allowedCIDRs
	uc.allowedPorts = allowedPorts
	uc.ffmpegTimeout = ffmpegTimeout
	if maxConcurrent <= 0 {
		maxConcurrent = 4
	}
	uc.directSem = make(chan struct{}, maxConcurrent)
}

// Create validates and inserts a new capture request for camera, and wakes
// any long-poll waiting on the camera's edge.
func (uc *UseCase) Create(ctx context.Context, camera *domain.Camera, projectID, requestedBy, kind string, datasetID *string) (*domain.CaptureRequest, error) {
	if !camera.Enabled {
		return nil, ErrCameraDisabled
	}
	switch kind {
	case domain.CaptureKindSnapshot:
		if datasetID != nil {
			return nil, ErrInvalidKind
		}
	case domain.CaptureKindDatasetCapture:
		if datasetID == nil || *datasetID == "" {
			return nil, ErrInvalidKind
		}
		ds, err := uc.mediaUC.GetDataset(ctx, *datasetID)
		if err != nil {
			return nil, err
		}
		if ds.ProjectID != projectID {
			return nil, ErrDatasetMismatch
		}
	default:
		return nil, ErrInvalidKind
	}

	now := uc.now()
	edgeID, cameraID := camera.EdgeID, camera.ID
	cr := &domain.CaptureRequest{
		ProjectID:    projectID,
		EdgeID:       &edgeID,
		CameraID:     &cameraID,
		CameraSource: domain.CaptureSourceEdge,
		DatasetID:    datasetID,
		Kind:         kind,
		Status:       domain.CaptureStatusPending,
		RequestedBy:  requestedBy,
		ExpiresAt:    now.Add(uc.captureTimeout),
	}
	if err := uc.repo.Create(ctx, cr); err != nil {
		return nil, fmt.Errorf("create capture request: %w", err)
	}
	uc.hub.Notify(camera.EdgeID)
	return cr, nil
}

// CreateDirect validates and inserts a capture request for a caller-supplied
// rtspURL (no Edge, no pre-registered camera), then immediately fulfills it
// in the background — there is nothing to long-poll for since ai-service
// performs the capture itself. rtspURL is never persisted (it may embed
// credentials) — it only lives in this call's stack and the detached
// goroutine's closure.
func (uc *UseCase) CreateDirect(ctx context.Context, rtspURL, projectID, requestedBy, kind string, datasetID *string) (*domain.CaptureRequest, error) {
	if !uc.directEnabled {
		return nil, ErrDirectDisabled
	}
	if rtspURL == "" || (!hasScheme(rtspURL, "rtsp://") && !hasScheme(rtspURL, "rtsps://")) {
		return nil, ErrInvalidRtspURL
	}
	switch kind {
	case domain.CaptureKindSnapshot:
		if datasetID != nil {
			return nil, ErrInvalidKind
		}
	case domain.CaptureKindDatasetCapture:
		if datasetID == nil || *datasetID == "" {
			return nil, ErrInvalidKind
		}
		ds, err := uc.mediaUC.GetDataset(ctx, *datasetID)
		if err != nil {
			return nil, err
		}
		if ds.ProjectID != projectID {
			return nil, ErrDatasetMismatch
		}
	default:
		return nil, ErrInvalidKind
	}

	now := uc.now()
	cr := &domain.CaptureRequest{
		ProjectID:    projectID,
		CameraSource: domain.CaptureSourceDirect,
		DatasetID:    datasetID,
		Kind:         kind,
		Status:       domain.CaptureStatusPending,
		RequestedBy:  requestedBy,
		ExpiresAt:    now.Add(uc.captureTimeout),
	}
	if err := uc.repo.Create(ctx, cr); err != nil {
		return nil, fmt.Errorf("create capture request: %w", err)
	}

	// Detach from the HTTP request's context so cancellation on response
	// doesn't abort a capture already underway.
	go uc.fulfillDirect(context.WithoutCancel(ctx), cr, rtspURL)
	return cr, nil
}

func hasScheme(url, scheme string) bool {
	return len(url) >= len(scheme) && url[:len(scheme)] == scheme
}

func (uc *UseCase) fulfillDirect(ctx context.Context, cr *domain.CaptureRequest, rtspURL string) {
	uc.directSem <- struct{}{}
	defer func() { <-uc.directSem }()

	if err := rtspsafe.CheckURL(rtspURL, uc.allowedCIDRs, uc.allowedPorts, rtspsafe.DefaultLookupIP); err != nil {
		log.Printf("[capture] direct request %s rejected by network policy: %v", cr.ID, err)
		uc.finishFailure(ctx, cr.ID, domain.CaptureErrNetworkNotAllowed, "camera network is not in the allowed range")
		return
	}

	data, err := rtspsafe.CaptureFrame(ctx, rtspURL, uc.ffmpegTimeout)
	if err != nil {
		log.Printf("[capture] direct request %s ffmpeg failed: %v", cr.ID, err)
		uc.finishFailure(ctx, cr.ID, domain.CaptureErrFfmpegFailed, "capture failed")
		return
	}

	switch cr.Kind {
	case domain.CaptureKindSnapshot:
		uc.finishSnapshot(ctx, cr, data, "image/jpeg")
	case domain.CaptureKindDatasetCapture:
		uc.finishDatasetCapture(ctx, cr, data)
	}
}

func (uc *UseCase) finishDatasetCapture(ctx context.Context, cr *domain.CaptureRequest, data []byte) {
	if cr.DatasetID == nil {
		uc.finishFailure(ctx, cr.ID, domain.CaptureErrUploadFailed, "no dataset specified")
		return
	}
	filename := fmt.Sprintf("direct_%s.jpg", cr.ID)
	img, err := uc.mediaUC.UploadImage(ctx, *cr.DatasetID, filename, "image/jpeg", int64(len(data)), bytes.NewReader(data))
	if err != nil {
		log.Printf("[capture] direct request %s upload failed: %v", cr.ID, err)
		uc.finishFailure(ctx, cr.ID, domain.CaptureErrUploadFailed, "failed to store captured image")
		return
	}
	if err := uc.repo.MarkSucceededImage(ctx, cr.ID, img.ID); err != nil {
		log.Printf("[capture] direct request %s status update failed: %v", cr.ID, err)
	}
}

func (uc *UseCase) finishSnapshot(ctx context.Context, cr *domain.CaptureRequest, data []byte, contentType string) {
	if err := uc.storeSnapshot(ctx, cr, data, contentType); err != nil {
		log.Printf("[capture] direct request %s snapshot store failed: %v", cr.ID, err)
		uc.finishFailure(ctx, cr.ID, domain.CaptureErrUploadFailed, "failed to store snapshot")
	}
}

func (uc *UseCase) finishFailure(ctx context.Context, id, code, message string) {
	if err := uc.repo.MarkFailed(ctx, id, code, message); err != nil {
		log.Printf("[capture] request %s failure status update failed: %v", id, err)
	}
}

// GetForBrowser loads a capture request, scoped to projectID, lazily flipping
// an expired pending/in_progress row to timeout.
func (uc *UseCase) GetForBrowser(ctx context.Context, id, projectID string) (*domain.CaptureRequest, error) {
	// id is a raw path param — a malformed value (e.g. the frontend sending
	// the literal string "undefined") must not reach the DB, where the
	// `id` column's uuid type would reject it with a driver error distinct
	// from sql.ErrNoRows, surfacing as a 500 instead of a 404.
	if _, err := uuid.Parse(id); err != nil {
		return nil, ErrNotFound
	}
	cr, err := uc.repo.GetByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if cr == nil {
		return nil, ErrNotFound
	}
	if cr.ProjectID != projectID {
		return nil, ErrForbidden
	}
	if (cr.Status == domain.CaptureStatusPending || cr.Status == domain.CaptureStatusInProgress) &&
		!cr.ExpiresAt.After(uc.now()) {
		updated, err := uc.repo.MarkTimeoutIfExpired(ctx, id, uc.now())
		if err != nil {
			return nil, err
		}
		if updated != nil {
			return updated, nil
		}
	}
	return cr, nil
}

// LongPollForEdge blocks (bounded by longPollWait and ctx) until a pending
// capture request is claimed for edgeID, or returns nil, nil on timeout.
func (uc *UseCase) LongPollForEdge(ctx context.Context, edgeID string) (*domain.CaptureRequest, error) {
	deadline := uc.now().Add(uc.longPollWait)

	if cr, err := uc.repo.ClaimNextPending(ctx, edgeID, uc.now()); err != nil {
		return nil, err
	} else if cr != nil {
		return cr, nil
	}

	ch := uc.hub.Subscribe(edgeID)
	defer uc.hub.Unsubscribe(edgeID, ch)

	ticker := time.NewTicker(1500 * time.Millisecond)
	defer ticker.Stop()

	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return nil, nil
		}
		timer := time.NewTimer(remaining)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, nil
		case <-timer.C:
			return nil, nil
		case <-ch:
			timer.Stop()
		case <-ticker.C:
			timer.Stop()
		}
		cr, err := uc.repo.ClaimNextPending(ctx, edgeID, uc.now())
		if err != nil {
			return nil, err
		}
		if cr != nil {
			return cr, nil
		}
	}
}

func (uc *UseCase) getOwnedByEdge(ctx context.Context, id, edgeID string) (*domain.CaptureRequest, error) {
	cr, err := uc.repo.GetByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if cr == nil {
		return nil, ErrNotFound
	}
	if cr.EdgeID == nil || *cr.EdgeID != edgeID {
		return nil, ErrForbidden
	}
	return cr, nil
}

// SubmitDatasetCaptureResult records a successful dataset_capture: imageID
// must belong to the request's dataset. The Edge is expected to have already
// uploaded the image via the existing edge upload endpoint.
func (uc *UseCase) SubmitDatasetCaptureResult(ctx context.Context, id, edgeID, imageID string) error {
	cr, err := uc.getOwnedByEdge(ctx, id, edgeID)
	if err != nil {
		return err
	}
	if cr.Kind != domain.CaptureKindDatasetCapture {
		return ErrInvalidKind
	}
	img, err := uc.mediaUC.GetImage(ctx, imageID)
	if err != nil {
		return err
	}
	if cr.DatasetID == nil || img.DatasetID != *cr.DatasetID {
		return ErrDatasetMismatch
	}
	return uc.repo.MarkSucceededImage(ctx, id, imageID)
}

// SubmitSnapshotResult stores a preview snapshot's JPEG bytes in S3 (not as a
// dataset Image) and marks the request succeeded.
func (uc *UseCase) SubmitSnapshotResult(ctx context.Context, id, edgeID string, data []byte, contentType string) error {
	cr, err := uc.getOwnedByEdge(ctx, id, edgeID)
	if err != nil {
		return err
	}
	if cr.Kind != domain.CaptureKindSnapshot {
		return ErrInvalidKind
	}
	return uc.storeSnapshot(ctx, cr, data, contentType)
}

// storeSnapshot is the shared "given raw JPEG bytes, persist as a preview
// and mark succeeded" body used by both the edge-authenticated HTTP result
// path (SubmitSnapshotResult) and the in-process direct-capture path
// (finishSnapshot).
func (uc *UseCase) storeSnapshot(ctx context.Context, cr *domain.CaptureRequest, data []byte, contentType string) error {
	if int64(len(data)) > uc.maxSnapshotBytes {
		return ErrSnapshotTooLarge
	}
	key := "capture-previews/" + cr.ID + ".jpg"
	if err := uc.storage.PutObject(ctx, uc.bucket, key, data, contentType); err != nil {
		return fmt.Errorf("store snapshot: %w", err)
	}
	return uc.repo.MarkSucceededSnapshot(ctx, cr.ID, key)
}

// SubmitFailure records a capture failure reported by the owning edge.
func (uc *UseCase) SubmitFailure(ctx context.Context, id, edgeID, code, message string) error {
	if _, err := uc.getOwnedByEdge(ctx, id, edgeID); err != nil {
		return err
	}
	return uc.repo.MarkFailed(ctx, id, code, message)
}

// PresignSnapshotURL returns a short-lived URL for a succeeded snapshot's
// stored JPEG.
func (uc *UseCase) PresignSnapshotURL(ctx context.Context, cr *domain.CaptureRequest) (string, error) {
	if cr.ResultStorageKey == nil {
		return "", ErrNotFound
	}
	return uc.storage.PresignedGetURL(ctx, uc.bucket, *cr.ResultStorageKey, 60)
}
