package livepreview

import (
	"ai-service/internal/domain"
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"
)

// fakeHub is a minimal in-memory stand-in for *hub.LivePreviewHub,
// implementing just enough of the local hub interface to exercise the
// usecase's own logic without pulling in internal/hub (kept dependency-free
// per this package's testability goal).
type fakeHub struct {
	mu       sync.Mutex
	sessions map[string]*domain.LiveSession
	frames   map[string]*domain.LiveFrame
	byCamera map[string]string
	signals  map[string]map[string][]domain.LiveSignal
}

func newFakeHub() *fakeHub {
	return &fakeHub{
		sessions: map[string]*domain.LiveSession{},
		frames:   map[string]*domain.LiveFrame{},
		byCamera: map[string]string{},
		signals:  map[string]map[string][]domain.LiveSignal{},
	}
}

func (f *fakeHub) CreateSession(s domain.LiveSession) (*domain.LiveSession, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if existingID, ok := f.byCamera[s.CameraID]; ok {
		if e, ok := f.sessions[existingID]; ok && !domain.LiveSessionStatusIsTerminal(e.Status) {
			return nil, errors.New("camera already active")
		}
	}
	copy := s
	f.sessions[s.ID] = &copy
	f.byCamera[s.CameraID] = s.ID
	out := copy
	return &out, nil
}

func (f *fakeHub) GetSession(id string) (*domain.LiveSession, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	s, ok := f.sessions[id]
	if !ok {
		return nil, false
	}
	out := *s
	return &out, true
}

func (f *fakeHub) ClaimNextForEdge(edgeID string) *domain.LiveSession {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, s := range f.sessions {
		if s.EdgeID == edgeID && s.Status == domain.LiveSessionStatusPending {
			out := *s
			return &out
		}
	}
	return nil
}

func (f *fakeHub) SetStatus(id, status string, errCode, errMsg *string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	s, ok := f.sessions[id]
	if !ok {
		return errors.New("not found")
	}
	if domain.LiveSessionStatusIsTerminal(s.Status) {
		return errors.New("terminal")
	}
	s.Status = status
	s.ErrorCode = errCode
	s.ErrorMessage = errMsg
	return nil
}

func (f *fakeHub) TouchIdle(id string, idleExpiresAt time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if s, ok := f.sessions[id]; ok {
		s.IdleExpiresAt = idleExpiresAt
	}
}

func (f *fakeHub) PushFrame(id string, seq uint64, data []byte, contentType string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	s, ok := f.sessions[id]
	if !ok {
		return errors.New("not found")
	}
	if domain.LiveSessionStatusIsTerminal(s.Status) {
		return errors.New("terminal")
	}
	f.frames[id] = &domain.LiveFrame{Sequence: seq, Data: data, ContentType: contentType, UpdatedAt: time.Now()}
	return nil
}

func (f *fakeHub) GetFrame(id string) *domain.LiveFrame {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.frames[id]
}

func (f *fakeHub) SubscribeFrame(string) chan struct{}    { return make(chan struct{}) }
func (f *fakeHub) UnsubscribeFrame(string, chan struct{}) {}
func (f *fakeHub) SubscribeEdge(string) chan struct{}     { return make(chan struct{}) }
func (f *fakeHub) UnsubscribeEdge(string, chan struct{})  {}
func (f *fakeHub) PushSignal(id, target string, signal domain.LiveSignal) (domain.LiveSignal, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	s, ok := f.sessions[id]
	if !ok {
		return domain.LiveSignal{}, errors.New("not found")
	}
	if domain.LiveSessionStatusIsTerminal(s.Status) {
		return domain.LiveSignal{}, errors.New("terminal")
	}
	if f.signals[id] == nil {
		f.signals[id] = map[string][]domain.LiveSignal{}
	}
	signal.Sequence = uint64(len(f.signals[id][target]) + 1)
	f.signals[id][target] = append(f.signals[id][target], signal)
	return signal, nil
}
func (f *fakeHub) GetSignalsAfter(id, target string, after uint64) ([]domain.LiveSignal, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []domain.LiveSignal
	for _, signal := range f.signals[id][target] {
		if signal.Sequence > after {
			out = append(out, signal)
		}
	}
	return out, nil
}
func (f *fakeHub) SubscribeSignal(string, string) chan struct{}    { return make(chan struct{}) }
func (f *fakeHub) UnsubscribeSignal(string, string, chan struct{}) {}

var testCamera = &domain.Camera{ID: "camera-1", EdgeID: "edge-1", CameraKey: "cam1", Enabled: true}

func newTestUseCase(h *fakeHub, now time.Time) *UseCase {
	uc := New(h, Config{LongPollWait: 50 * time.Millisecond})
	uc.now = func() time.Time { return now }
	return uc
}

func TestCreate_RejectsDisabledCamera(t *testing.T) {
	uc := newTestUseCase(newFakeHub(), time.Now())
	disabled := &domain.Camera{ID: "camera-2", EdgeID: "edge-1", Enabled: false}

	_, err := uc.Create(context.Background(), disabled, "project-1", "user-1")
	if !errors.Is(err, ErrCameraDisabled) {
		t.Fatalf("expected ErrCameraDisabled, got %v", err)
	}
}

func TestCreateStillModeIsAcceptedAndUnknownModesAreNot(t *testing.T) {
	uc := newTestUseCase(newFakeHub(), time.Now())
	session, err := uc.CreateWithOptions(context.Background(), testCamera, "project-1", "user-1", CreateOptions{Mode: domain.LivePreviewModeStill})
	if err != nil {
		t.Fatal(err)
	}
	if session.Mode != domain.LivePreviewModeStill {
		t.Fatalf("still mode was not preserved: %+v", session)
	}
	// The allow-list must still reject anything else.
	if _, err := uc.CreateWithOptions(context.Background(), testCamera, "project-1", "user-1", CreateOptions{Mode: "hd"}); !errors.Is(err, ErrBadSignal) {
		t.Fatalf("expected an unknown mode to be rejected, got %v", err)
	}
}

func TestCreateAIRequiresDeploymentAndPreservesSelection(t *testing.T) {
	uc := newTestUseCase(newFakeHub(), time.Now())
	if _, err := uc.CreateWithOptions(context.Background(), testCamera, "project-1", "user-1", CreateOptions{Mode: domain.LivePreviewModeAI}); !errors.Is(err, ErrBadSignal) {
		t.Fatalf("expected missing AI deployment to be rejected, got %v", err)
	}
	session, err := uc.CreateWithOptions(context.Background(), testCamera, "project-1", "user-1", CreateOptions{Mode: domain.LivePreviewModeAI, DeploymentID: "deployment-1"})
	if err != nil {
		t.Fatal(err)
	}
	if session.Mode != domain.LivePreviewModeAI || session.DeploymentID != "deployment-1" {
		t.Fatalf("AI preview selection was not preserved: %+v", session)
	}
}

func TestGetForBrowser_RejectsWrongProject(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeHub(), now)
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := uc.GetForBrowser(context.Background(), s.ID, "other-project"); !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden, got %v", err)
	}
}

func TestGetForBrowser_RejectsUnknownID(t *testing.T) {
	uc := newTestUseCase(newFakeHub(), time.Now())
	if _, err := uc.GetForBrowser(context.Background(), "nonexistent", "project-1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
}

func TestPushFrame_RejectsWrongEdge(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeHub(), now)
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	err = uc.PushFrame(context.Background(), s.ID, "some-other-edge", 1, []byte("x"), "image/jpeg")
	if !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden, got %v", err)
	}
}

func TestPushFrame_RejectsOversizedFrame(t *testing.T) {
	now := time.Now()
	h := newFakeHub()
	uc := New(h, Config{MaxFrameBytes: 4, LongPollWait: 50 * time.Millisecond})
	uc.now = func() time.Time { return now }
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	err = uc.PushFrame(context.Background(), s.ID, testCamera.EdgeID, 1, []byte("toolarge"), "image/jpeg")
	if !errors.Is(err, ErrFrameTooLarge) {
		t.Fatalf("expected ErrFrameTooLarge, got %v", err)
	}
}

func TestPushFrame_RejectsBadContentType(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeHub(), now)
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	err = uc.PushFrame(context.Background(), s.ID, testCamera.EdgeID, 1, []byte("x"), "image/png")
	if !errors.Is(err, ErrBadContentType) {
		t.Fatalf("expected ErrBadContentType, got %v", err)
	}
}

func TestPushFrame_AcceptsValidJPEGFrame(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeHub(), now)
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	if err := uc.PushFrame(context.Background(), s.ID, testCamera.EdgeID, 1, []byte("jpegdata"), "image/jpeg"); err != nil {
		t.Fatal(err)
	}
}

func TestGetFrame_SequenceOrdering(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeHub(), now)
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	if err := uc.PushFrame(context.Background(), s.ID, testCamera.EdgeID, 5, []byte("frame5"), "image/jpeg"); err != nil {
		t.Fatal(err)
	}

	// Requesting after=5 should NOT return frame 5 again (times out with no frame).
	f, _, err := uc.GetFrame(context.Background(), s.ID, "project-1", 5)
	if err != nil {
		t.Fatal(err)
	}
	if f != nil {
		t.Fatalf("expected no frame for after=5 when latest sequence is 5, got %+v", f)
	}

	// Requesting after=4 should return frame 5 immediately.
	f, _, err = uc.GetFrame(context.Background(), s.ID, "project-1", 4)
	if err != nil {
		t.Fatal(err)
	}
	if f == nil || f.Sequence != 5 {
		t.Fatalf("expected frame 5, got %+v", f)
	}
}

func TestGetForBrowser_LazilyExpiresStaleSession(t *testing.T) {
	created := time.Now()
	uc := newTestUseCase(newFakeHub(), created)
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}

	// Advance past the hard expiry without ever activating the session.
	uc.now = func() time.Time { return created.Add(20 * time.Minute) }

	got, err := uc.GetForBrowser(context.Background(), s.ID, "project-1")
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != domain.LiveSessionStatusExpired {
		t.Fatalf("expected expired, got %s", got.Status)
	}
}

func TestStop_IsIdempotent(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeHub(), now)
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	if err := uc.Stop(context.Background(), s.ID, "project-1"); err != nil {
		t.Fatal(err)
	}
	// Second stop on an already-stopped session must still succeed.
	if err := uc.Stop(context.Background(), s.ID, "project-1"); err != nil {
		t.Fatalf("expected idempotent success, got %v", err)
	}
	got, _ := uc.GetForBrowser(context.Background(), s.ID, "project-1")
	if got.Status != domain.LiveSessionStatusStopped {
		t.Fatalf("expected stopped, got %s", got.Status)
	}
}

func TestLongPollForEdge_ClaimsImmediately(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeHub(), now)
	created, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}

	s, cfg, err := uc.LongPollForEdge(context.Background(), testCamera.EdgeID)
	if err != nil {
		t.Fatal(err)
	}
	if s == nil || s.ID != created.ID {
		t.Fatalf("expected to claim %s, got %+v", created.ID, s)
	}
	if cfg.FPS != 5 || cfg.MaxWidth != 1280 || cfg.JPEGQuality != 5 {
		t.Fatalf("unexpected default frame config: %+v", cfg)
	}
}

func TestLongPollForEdge_TimesOutWithNoWork(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeHub(), now)

	start := time.Now()
	s, _, err := uc.LongPollForEdge(context.Background(), "edge-with-nothing-pending")
	if err != nil {
		t.Fatal(err)
	}
	if s != nil {
		t.Fatalf("expected nil, got %+v", s)
	}
	if elapsed := time.Since(start); elapsed < 40*time.Millisecond {
		t.Fatalf("expected to wait out LongPollWait (~50ms), only waited %v", elapsed)
	}
}

func TestSetEdgeState_RejectsWrongEdge(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeHub(), now)
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	err = uc.SetEdgeState(context.Background(), s.ID, "wrong-edge", domain.LiveSessionStatusActive, nil, nil)
	if !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden, got %v", err)
	}
}

func TestWebRTCSignalsValidateOwnershipKindAndDirection(t *testing.T) {
	now := time.Now()
	h := newFakeHub()
	uc := newTestUseCase(h, now)
	session, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	if err := uc.PushEdgeSignal(context.Background(), session.ID, "wrong-edge", domain.LiveSignal{Kind: domain.LiveSignalOffer, SDP: "offer"}); !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected forbidden, got %v", err)
	}
	if err := uc.PushBrowserSignal(context.Background(), session.ID, "project-1", domain.LiveSignal{Kind: domain.LiveSignalOffer, SDP: "offer"}); !errors.Is(err, ErrBadSignal) {
		t.Fatalf("expected bad browser signal, got %v", err)
	}
	if err := uc.PushEdgeSignal(context.Background(), session.ID, "edge-1", domain.LiveSignal{Kind: domain.LiveSignalOffer, SDP: "offer"}); err != nil {
		t.Fatal(err)
	}
	signals, _, err := uc.PollBrowserSignals(context.Background(), session.ID, "project-1", 0)
	if err != nil || len(signals) != 1 || signals[0].Kind != domain.LiveSignalOffer {
		t.Fatalf("unexpected browser signals: %v err=%v", signals, err)
	}
}

func TestEdgeCanRelayBoundedOverlayMetadata(t *testing.T) {
	h := newFakeHub()
	uc := newTestUseCase(h, time.Now())
	session, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	metadata := json.RawMessage(`{"deployment_id":"deployment-1","objects":[]}`)
	if err := uc.PushEdgeSignal(context.Background(), session.ID, "edge-1", domain.LiveSignal{Kind: domain.LiveSignalOverlay, Metadata: metadata}); err != nil {
		t.Fatal(err)
	}
	signals, _, err := uc.PollBrowserSignals(context.Background(), session.ID, "project-1", 0)
	if err != nil || len(signals) != 1 || string(signals[0].Metadata) != string(metadata) {
		t.Fatalf("unexpected overlay relay: %v err=%v", signals, err)
	}
}

func TestPushEdgeSignal_EndedSessionIsGoneNotServerError(t *testing.T) {
	uc := newTestUseCase(newFakeHub(), time.Now())
	s, err := uc.Create(context.Background(), testCamera, "project-1", "user-1")
	if err != nil {
		t.Fatal(err)
	}
	ice := domain.LiveSignal{Kind: domain.LiveSignalICE, Candidate: "candidate:1 1 UDP 1 10.0.0.1 5000 typ host"}
	if err := uc.PushEdgeSignal(context.Background(), s.ID, testCamera.EdgeID, ice); err != nil {
		t.Fatalf("live session: %v", err)
	}
	// The browser closes the session while the Edge is still trickling ICE.
	if err := uc.Stop(context.Background(), s.ID, "project-1"); err != nil {
		t.Fatal(err)
	}
	err = uc.PushEdgeSignal(context.Background(), s.ID, testCamera.EdgeID, ice)
	if !errors.Is(err, ErrSessionEnded) {
		t.Fatalf("expected ErrSessionEnded, got %v", err)
	}
}
