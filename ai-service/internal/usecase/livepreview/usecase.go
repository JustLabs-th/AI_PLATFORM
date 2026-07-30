// Package livepreview implements Edge-camera live preview sessions
// (plan.md §7.1): a browser starts a session, the owning Edge runs a
// persistent FFmpeg process and pushes JPEG frames, and the browser
// long-polls for the latest frame. Entirely in-memory (internal/hub) — no
// Postgres table, no frame ever touches disk/logs.
package livepreview

import (
	"ai-service/internal/domain"
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
)

var (
	ErrNotFound       = errors.New("live session not found")
	ErrForbidden      = errors.New("live session does not belong to caller")
	ErrCameraDisabled = errors.New("camera is disabled")
	ErrAlreadyActive  = errors.New("camera already has an active live session, or edge is at its session limit")
	ErrFrameTooLarge  = errors.New("frame exceeds max allowed size")
	ErrBadContentType = errors.New("frame must be image/jpeg")
)

// hub is the minimal interface this usecase depends on (satisfied by
// *hub.LivePreviewHub); kept local so the usecase is testable without a
// real hub, mirroring internal/usecase/capture's pattern.
type hub interface {
	CreateSession(s domain.LiveSession) (*domain.LiveSession, error)
	GetSession(id string) (*domain.LiveSession, bool)
	ClaimNextForEdge(edgeID string) *domain.LiveSession
	SetStatus(id, status string, errCode, errMsg *string) error
	TouchIdle(id string, idleExpiresAt time.Time)
	PushFrame(id string, seq uint64, data []byte, contentType string) error
	GetFrame(id string) *domain.LiveFrame
	SubscribeFrame(id string) chan struct{}
	UnsubscribeFrame(id string, ch chan struct{})
	SubscribeEdge(edgeID string) chan struct{}
	UnsubscribeEdge(edgeID string, ch chan struct{})
}

type Config struct {
	IdleTimeout    time.Duration
	MaxSessionTime time.Duration
	LongPollWait   time.Duration
	MaxFrameBytes  int64
	FPS            int
	MaxWidth       int
	JPEGQuality    int
}

type UseCase struct {
	hub hub
	cfg Config
	now func() time.Time
}

func New(h hub, cfg Config) *UseCase {
	if cfg.IdleTimeout <= 0 {
		cfg.IdleTimeout = 2 * time.Minute
	}
	if cfg.MaxSessionTime <= 0 {
		cfg.MaxSessionTime = 15 * time.Minute
	}
	if cfg.LongPollWait <= 0 {
		cfg.LongPollWait = 15 * time.Second
	}
	if cfg.MaxFrameBytes <= 0 {
		cfg.MaxFrameBytes = 2 << 20
	}
	if cfg.FPS <= 0 {
		cfg.FPS = 5
	}
	if cfg.MaxWidth <= 0 {
		cfg.MaxWidth = 1280
	}
	if cfg.JPEGQuality <= 0 {
		cfg.JPEGQuality = 5
	}
	return &UseCase{hub: h, cfg: cfg, now: time.Now}
}

// FrameConfig is handed to an Edge when it claims a session, telling it how
// to run FFmpeg.
type FrameConfig struct {
	FPS         int
	MaxWidth    int
	JPEGQuality int
}

func (uc *UseCase) frameConfig() FrameConfig {
	return FrameConfig{FPS: uc.cfg.FPS, MaxWidth: uc.cfg.MaxWidth, JPEGQuality: uc.cfg.JPEGQuality}
}

// Create starts a new pending live session for camera, owned by edgeID.
func (uc *UseCase) Create(ctx context.Context, camera *domain.Camera, projectID, requestedBy string) (*domain.LiveSession, error) {
	if !camera.Enabled {
		return nil, ErrCameraDisabled
	}
	now := uc.now()
	s := domain.LiveSession{
		ID:            uuid.NewString(),
		ProjectID:     projectID,
		EdgeID:        camera.EdgeID,
		CameraID:      camera.ID,
		CameraKey:     camera.CameraKey,
		RequestedBy:   requestedBy,
		Status:        domain.LiveSessionStatusPending,
		CreatedAt:     now,
		UpdatedAt:     now,
		IdleExpiresAt: now.Add(uc.cfg.IdleTimeout),
		HardExpiresAt: now.Add(uc.cfg.MaxSessionTime),
	}
	created, err := uc.hub.CreateSession(s)
	if err != nil {
		return nil, ErrAlreadyActive
	}
	return created, nil
}

// GetForBrowser loads a session scoped to projectID.
func (uc *UseCase) GetForBrowser(ctx context.Context, id, projectID string) (*domain.LiveSession, error) {
	s, ok := uc.hub.GetSession(id)
	if !ok {
		return nil, ErrNotFound
	}
	if s.ProjectID != projectID {
		return nil, ErrForbidden
	}
	uc.lazyExpire(s)
	return s, nil
}

func (uc *UseCase) lazyExpire(s *domain.LiveSession) {
	if domain.LiveSessionStatusIsTerminal(s.Status) {
		return
	}
	now := uc.now()
	if now.After(s.HardExpiresAt) || (!s.IdleExpiresAt.IsZero() && now.After(s.IdleExpiresAt)) {
		code := domain.LiveErrSessionExpired
		_ = uc.hub.SetStatus(s.ID, domain.LiveSessionStatusExpired, &code, nil)
		if updated, ok := uc.hub.GetSession(s.ID); ok {
			*s = *updated
		}
	}
}

// GetFrame long-polls (bounded by LongPollWait and ctx) for a frame with
// Sequence > afterSeq, or returns the session's terminal state if it ends
// first. Returns (frame, session, error); frame is nil if the session ended
// or timed out without a new frame.
func (uc *UseCase) GetFrame(ctx context.Context, id, projectID string, afterSeq uint64) (*domain.LiveFrame, *domain.LiveSession, error) {
	// Validates project ownership and lazily expires the session if past
	// deadline; the fresh status is re-read from the hub inside check().
	if _, err := uc.GetForBrowser(ctx, id, projectID); err != nil {
		return nil, nil, err
	}

	deadline := uc.now().Add(uc.cfg.LongPollWait)
	check := func() (*domain.LiveFrame, *domain.LiveSession, bool) {
		cur, ok := uc.hub.GetSession(id)
		if !ok {
			return nil, nil, true
		}
		f := uc.hub.GetFrame(id)
		if f != nil && f.Sequence > afterSeq {
			uc.hub.TouchIdle(id, uc.now().Add(uc.cfg.IdleTimeout))
			return f, cur, true
		}
		if domain.LiveSessionStatusIsTerminal(cur.Status) {
			return nil, cur, true
		}
		return nil, cur, false
	}

	if f, cur, done := check(); done {
		return f, cur, nil
	}

	ch := uc.hub.SubscribeFrame(id)
	defer uc.hub.UnsubscribeFrame(id, ch)

	ticker := time.NewTicker(1500 * time.Millisecond)
	defer ticker.Stop()

	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			cur, _ := uc.hub.GetSession(id)
			return nil, cur, nil
		}
		timer := time.NewTimer(remaining)
		select {
		case <-ctx.Done():
			timer.Stop()
			cur, _ := uc.hub.GetSession(id)
			return nil, cur, nil
		case <-timer.C:
			cur, _ := uc.hub.GetSession(id)
			return nil, cur, nil
		case <-ch:
			timer.Stop()
		case <-ticker.C:
			timer.Stop()
		}
		if f, cur, done := check(); done {
			return f, cur, nil
		}
	}
}

// Stop idempotently ends a session; already-terminal sessions are a no-op
// success (matches plan.md's "idempotently marks stopped" contract).
func (uc *UseCase) Stop(ctx context.Context, id, projectID string) error {
	s, err := uc.GetForBrowser(ctx, id, projectID)
	if err != nil {
		return err
	}
	if domain.LiveSessionStatusIsTerminal(s.Status) {
		return nil
	}
	if err := uc.hub.SetStatus(id, domain.LiveSessionStatusStopped, nil, nil); err != nil {
		return nil // lost the race with another terminal transition — still a success from the caller's view
	}
	return nil
}

// LongPollForEdge blocks (bounded by LongPollWait and ctx) until a pending
// session is claimed for edgeID, or returns nil, nil on timeout.
func (uc *UseCase) LongPollForEdge(ctx context.Context, edgeID string) (*domain.LiveSession, FrameConfig, error) {
	if s := uc.hub.ClaimNextForEdge(edgeID); s != nil {
		return s, uc.frameConfig(), nil
	}

	ch := uc.hub.SubscribeEdge(edgeID)
	defer uc.hub.UnsubscribeEdge(edgeID, ch)

	deadline := uc.now().Add(uc.cfg.LongPollWait)
	ticker := time.NewTicker(1500 * time.Millisecond)
	defer ticker.Stop()

	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return nil, FrameConfig{}, nil
		}
		timer := time.NewTimer(remaining)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, FrameConfig{}, nil
		case <-timer.C:
			return nil, FrameConfig{}, nil
		case <-ch:
			timer.Stop()
		case <-ticker.C:
			timer.Stop()
		}
		if s := uc.hub.ClaimNextForEdge(edgeID); s != nil {
			return s, uc.frameConfig(), nil
		}
	}
}

func (uc *UseCase) getOwnedByEdge(id, edgeID string) (*domain.LiveSession, error) {
	s, ok := uc.hub.GetSession(id)
	if !ok {
		return nil, ErrNotFound
	}
	if s.EdgeID != edgeID {
		return nil, ErrForbidden
	}
	return s, nil
}

// GetForEdge loads a session scoped to edgeID — used by the Edge-facing
// frame-POST handler to decide whether to keep streaming, without a
// browser/project context.
func (uc *UseCase) GetForEdge(ctx context.Context, id, edgeID string) (*domain.LiveSession, error) {
	return uc.getOwnedByEdge(id, edgeID)
}

// SetEdgeState records the Edge's report of session state (active/failed).
func (uc *UseCase) SetEdgeState(ctx context.Context, id, edgeID, status string, errCode, errMsg *string) error {
	if _, err := uc.getOwnedByEdge(id, edgeID); err != nil {
		return err
	}
	if err := uc.hub.SetStatus(id, status, errCode, errMsg); err != nil {
		return nil // already terminal — Edge reporting late is not an error
	}
	return nil
}

// PushFrame records one frame from the owning Edge.
func (uc *UseCase) PushFrame(ctx context.Context, id, edgeID string, seq uint64, data []byte, contentType string) error {
	if _, err := uc.getOwnedByEdge(id, edgeID); err != nil {
		return err
	}
	if int64(len(data)) > uc.cfg.MaxFrameBytes {
		return ErrFrameTooLarge
	}
	if contentType != "" && contentType != "image/jpeg" {
		return ErrBadContentType
	}
	if err := uc.hub.PushFrame(id, seq, data, contentType); err != nil {
		return err
	}
	uc.hub.TouchIdle(id, uc.now().Add(uc.cfg.IdleTimeout))
	return nil
}
