package hub

import (
	"ai-service/internal/domain"
	"context"
	"errors"
	"sync"
	"time"
)

var (
	ErrLiveSessionNotFound     = errors.New("live session not found")
	ErrLiveSessionTerminal     = errors.New("live session already ended")
	ErrLiveCameraAlreadyActive = errors.New("camera already has an active live session")
)

type liveEntry struct {
	mu                sync.Mutex
	session           domain.LiveSession
	dispatched        bool // claimed by an Edge poll but not yet confirmed active/failed
	frame             *domain.LiveFrame
	frameSubs         map[chan struct{}]struct{}
	edgeSignals       []domain.LiveSignal
	browserSignals    []domain.LiveSignal
	edgeSignalSubs    map[chan struct{}]struct{}
	browserSignalSubs map[chan struct{}]struct{}
	nextEdgeSignal    uint64
	nextBrowserSignal uint64
}

const maxLiveSignalsPerDirection = 256

// LivePreviewHub is the sole source of truth for live-preview sessions —
// unlike CaptureHub (a pure wake signal backed by Postgres), there is no
// database backing this feature, so the hub owns session metadata, the
// latest-frame buffer, and both directions of long-poll notification
// (Edge-work and browser-frame).
type LivePreviewHub struct {
	mu                 sync.Mutex
	sessions           map[string]*liveEntry
	activeByCamera     map[string]string // cameraID -> sessionID, only while non-terminal
	edgeSubs           map[string]map[chan struct{}]struct{}
	maxSessionsPerEdge int
	edgeSessionCount   map[string]int
}

func NewLivePreviewHub(maxSessionsPerEdge int) *LivePreviewHub {
	if maxSessionsPerEdge <= 0 {
		maxSessionsPerEdge = 4
	}
	return &LivePreviewHub{
		sessions:           make(map[string]*liveEntry),
		activeByCamera:     make(map[string]string),
		edgeSubs:           make(map[string]map[chan struct{}]struct{}),
		maxSessionsPerEdge: maxSessionsPerEdge,
		edgeSessionCount:   make(map[string]int),
	}
}

// CreateSession registers a new pending session for cameraID, enforcing one
// active (non-terminal) session per camera and a per-Edge concurrency cap.
func (h *LivePreviewHub) CreateSession(s domain.LiveSession) (*domain.LiveSession, error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	if existingID, ok := h.activeByCamera[s.CameraID]; ok {
		if e, ok := h.sessions[existingID]; ok {
			e.mu.Lock()
			terminal := domain.LiveSessionStatusIsTerminal(e.session.Status)
			e.mu.Unlock()
			if !terminal {
				return nil, ErrLiveCameraAlreadyActive
			}
		}
	}
	if h.edgeSessionCount[s.EdgeID] >= h.maxSessionsPerEdge {
		return nil, ErrLiveCameraAlreadyActive
	}

	entry := &liveEntry{
		session: s, frameSubs: make(map[chan struct{}]struct{}),
		edgeSignalSubs: make(map[chan struct{}]struct{}), browserSignalSubs: make(map[chan struct{}]struct{}),
	}
	h.sessions[s.ID] = entry
	h.activeByCamera[s.CameraID] = s.ID
	h.edgeSessionCount[s.EdgeID]++

	h.notifyEdgeLocked(s.EdgeID)

	out := s
	return &out, nil
}

func (h *LivePreviewHub) GetSession(id string) (*domain.LiveSession, bool) {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return nil, false
	}
	entry.mu.Lock()
	defer entry.mu.Unlock()
	out := entry.session
	return &out, true
}

// ClaimNextForEdge returns the oldest not-yet-dispatched pending session for
// edgeID, marking it dispatched so a concurrent poll from the same Edge
// can't double-claim it. Returns nil if none is pending.
func (h *LivePreviewHub) ClaimNextForEdge(edgeID string) *domain.LiveSession {
	h.mu.Lock()
	defer h.mu.Unlock()

	var oldest *liveEntry
	for _, e := range h.sessions {
		e.mu.Lock()
		match := e.session.EdgeID == edgeID && e.session.Status == domain.LiveSessionStatusPending && !e.dispatched
		created := e.session.CreatedAt
		e.mu.Unlock()
		if match && (oldest == nil || created.Before(oldestCreatedAt(oldest))) {
			oldest = e
		}
	}
	if oldest == nil {
		return nil
	}
	oldest.mu.Lock()
	oldest.dispatched = true
	out := oldest.session
	oldest.mu.Unlock()
	return &out
}

func oldestCreatedAt(e *liveEntry) time.Time {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.session.CreatedAt
}

// SetStatus transitions a session's status (e.g. Edge reporting
// active/failed, or the browser/usecase stopping it). Terminal statuses
// release the per-camera and per-Edge slots.
func (h *LivePreviewHub) SetStatus(id, status string, errCode, errMsg *string) error {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return ErrLiveSessionNotFound
	}

	entry.mu.Lock()
	if domain.LiveSessionStatusIsTerminal(entry.session.Status) {
		entry.mu.Unlock()
		return ErrLiveSessionTerminal
	}
	entry.session.Status = status
	entry.session.ErrorCode = errCode
	entry.session.ErrorMessage = errMsg
	entry.session.UpdatedAt = time.Now()
	cameraID, edgeID := entry.session.CameraID, entry.session.EdgeID
	terminal := domain.LiveSessionStatusIsTerminal(status)
	entry.mu.Unlock()

	if terminal {
		h.releaseSlots(id, cameraID, edgeID)
		h.notifyFrameSubs(id) // wake any long-polling browser so it observes the terminal status
		h.notifySignalSubs(id, domain.LiveSignalTargetEdge)
		h.notifySignalSubs(id, domain.LiveSignalTargetBrowser)
	}
	return nil
}

func (h *LivePreviewHub) PushSignal(id, target string, signal domain.LiveSignal) (domain.LiveSignal, error) {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return domain.LiveSignal{}, ErrLiveSessionNotFound
	}
	entry.mu.Lock()
	if domain.LiveSessionStatusIsTerminal(entry.session.Status) {
		entry.mu.Unlock()
		return domain.LiveSignal{}, ErrLiveSessionTerminal
	}
	signal.CreatedAt = time.Now()
	switch target {
	case domain.LiveSignalTargetEdge:
		entry.nextEdgeSignal++
		signal.Sequence = entry.nextEdgeSignal
		entry.edgeSignals = appendBoundedSignal(entry.edgeSignals, signal)
	case domain.LiveSignalTargetBrowser:
		entry.nextBrowserSignal++
		signal.Sequence = entry.nextBrowserSignal
		entry.browserSignals = appendBoundedSignal(entry.browserSignals, signal)
	default:
		entry.mu.Unlock()
		return domain.LiveSignal{}, errors.New("invalid live signal target")
	}
	entry.mu.Unlock()
	h.notifySignalSubs(id, target)
	return signal, nil
}

func appendBoundedSignal(signals []domain.LiveSignal, signal domain.LiveSignal) []domain.LiveSignal {
	signals = append(signals, signal)
	if len(signals) > maxLiveSignalsPerDirection {
		signals = append([]domain.LiveSignal(nil), signals[len(signals)-maxLiveSignalsPerDirection:]...)
	}
	return signals
}

func (h *LivePreviewHub) GetSignalsAfter(id, target string, after uint64) ([]domain.LiveSignal, error) {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return nil, ErrLiveSessionNotFound
	}
	entry.mu.Lock()
	defer entry.mu.Unlock()
	source := entry.browserSignals
	if target == domain.LiveSignalTargetEdge {
		source = entry.edgeSignals
	} else if target != domain.LiveSignalTargetBrowser {
		return nil, errors.New("invalid live signal target")
	}
	out := make([]domain.LiveSignal, 0, len(source))
	for _, signal := range source {
		if signal.Sequence > after {
			out = append(out, signal)
		}
	}
	return out, nil
}

func (h *LivePreviewHub) SubscribeSignal(id, target string) chan struct{} {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		close(ch)
		return ch
	}
	entry.mu.Lock()
	if target == domain.LiveSignalTargetEdge {
		entry.edgeSignalSubs[ch] = struct{}{}
	} else {
		entry.browserSignalSubs[ch] = struct{}{}
	}
	entry.mu.Unlock()
	return ch
}

func (h *LivePreviewHub) UnsubscribeSignal(id, target string, ch chan struct{}) {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return
	}
	entry.mu.Lock()
	if target == domain.LiveSignalTargetEdge {
		delete(entry.edgeSignalSubs, ch)
	} else {
		delete(entry.browserSignalSubs, ch)
	}
	entry.mu.Unlock()
}

func (h *LivePreviewHub) notifySignalSubs(id, target string) {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return
	}
	entry.mu.Lock()
	source := entry.browserSignalSubs
	if target == domain.LiveSignalTargetEdge {
		source = entry.edgeSignalSubs
	}
	subs := make([]chan struct{}, 0, len(source))
	for ch := range source {
		subs = append(subs, ch)
	}
	entry.mu.Unlock()
	for _, ch := range subs {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

// TouchIdle refreshes a session's idle-expiry deadline (called on every
// frame push and every browser frame-poll, per plan.md's idle-timeout
// design).
func (h *LivePreviewHub) TouchIdle(id string, idleExpiresAt time.Time) {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return
	}
	entry.mu.Lock()
	if !domain.LiveSessionStatusIsTerminal(entry.session.Status) {
		entry.session.IdleExpiresAt = idleExpiresAt
	}
	entry.mu.Unlock()
}

// PushFrame replaces a session's latest frame and wakes any browser
// long-polling for a newer sequence. Returns ErrLiveSessionTerminal if the
// session has already ended.
func (h *LivePreviewHub) PushFrame(id string, seq uint64, data []byte, contentType string) error {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return ErrLiveSessionNotFound
	}

	entry.mu.Lock()
	if domain.LiveSessionStatusIsTerminal(entry.session.Status) {
		entry.mu.Unlock()
		return ErrLiveSessionTerminal
	}
	entry.frame = &domain.LiveFrame{Sequence: seq, Data: data, ContentType: contentType, UpdatedAt: time.Now()}
	entry.mu.Unlock()

	h.notifyFrameSubs(id)
	return nil
}

func (h *LivePreviewHub) GetFrame(id string) *domain.LiveFrame {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return nil
	}
	entry.mu.Lock()
	defer entry.mu.Unlock()
	return entry.frame
}

// SubscribeFrame returns a channel woken on every new frame or terminal
// status change for id. Caller must call UnsubscribeFrame when done.
func (h *LivePreviewHub) SubscribeFrame(id string) chan struct{} {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		close(ch)
		return ch
	}
	entry.mu.Lock()
	entry.frameSubs[ch] = struct{}{}
	entry.mu.Unlock()
	return ch
}

// UnsubscribeFrame deliberately does not close ch — see CaptureHub.Unsubscribe
// for why (notifyFrameSubs copies+sends outside the lock; racing a close
// here would panic on send-to-closed-channel). Callers only ever receive
// once via select, never range, so an unclosed, dropped channel is safe.
func (h *LivePreviewHub) UnsubscribeFrame(id string, ch chan struct{}) {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return
	}
	entry.mu.Lock()
	delete(entry.frameSubs, ch)
	entry.mu.Unlock()
}

func (h *LivePreviewHub) notifyFrameSubs(id string) {
	h.mu.Lock()
	entry, ok := h.sessions[id]
	h.mu.Unlock()
	if !ok {
		return
	}
	entry.mu.Lock()
	subs := make([]chan struct{}, 0, len(entry.frameSubs))
	for ch := range entry.frameSubs {
		subs = append(subs, ch)
	}
	entry.mu.Unlock()
	for _, ch := range subs {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

// SubscribeEdge/UnsubscribeEdge/NotifyEdge mirror CaptureHub's edge wake
// signal — used by the Edge long-poll for new live-preview work.
func (h *LivePreviewHub) SubscribeEdge(edgeID string) chan struct{} {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	if h.edgeSubs[edgeID] == nil {
		h.edgeSubs[edgeID] = make(map[chan struct{}]struct{})
	}
	h.edgeSubs[edgeID][ch] = struct{}{}
	h.mu.Unlock()
	return ch
}

// UnsubscribeEdge deliberately does not close ch — same race/rationale as
// UnsubscribeFrame above (NotifyEdge copies+sends outside the lock).
func (h *LivePreviewHub) UnsubscribeEdge(edgeID string, ch chan struct{}) {
	h.mu.Lock()
	if subs, ok := h.edgeSubs[edgeID]; ok {
		delete(subs, ch)
		if len(subs) == 0 {
			delete(h.edgeSubs, edgeID)
		}
	}
	h.mu.Unlock()
}

func (h *LivePreviewHub) NotifyEdge(edgeID string) {
	h.mu.Lock()
	h.notifyEdgeLocked(edgeID)
	h.mu.Unlock()
}

func (h *LivePreviewHub) notifyEdgeLocked(edgeID string) {
	for ch := range h.edgeSubs[edgeID] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func (h *LivePreviewHub) releaseSlots(sessionID, cameraID, edgeID string) {
	h.mu.Lock()
	if h.activeByCamera[cameraID] == sessionID {
		delete(h.activeByCamera, cameraID)
	}
	if h.edgeSessionCount[edgeID] > 0 {
		h.edgeSessionCount[edgeID]--
	}
	h.mu.Unlock()
}

// Sweep marks any session past its idle or hard expiry as expired and
// releases its slots. Correctness of expiry does not depend on this ever
// running (GetSession/frame-poll callers should also lazily check
// expiry) — it exists so idle sessions release their per-camera/per-Edge
// slot promptly instead of only when next observed.
func (h *LivePreviewHub) Sweep(now time.Time) {
	h.mu.Lock()
	var expired []*liveEntry
	for _, e := range h.sessions {
		e.mu.Lock()
		if !domain.LiveSessionStatusIsTerminal(e.session.Status) &&
			(now.After(e.session.HardExpiresAt) || (!e.session.IdleExpiresAt.IsZero() && now.After(e.session.IdleExpiresAt))) {
			e.session.Status = domain.LiveSessionStatusExpired
			code := domain.LiveErrSessionExpired
			e.session.ErrorCode = &code
			e.session.UpdatedAt = now
			expired = append(expired, e)
		}
		e.mu.Unlock()
	}
	h.mu.Unlock()

	for _, e := range expired {
		e.mu.Lock()
		id, cameraID, edgeID := e.session.ID, e.session.CameraID, e.session.EdgeID
		e.mu.Unlock()
		h.releaseSlots(id, cameraID, edgeID)
		h.notifyFrameSubs(id)
		h.notifySignalSubs(id, domain.LiveSignalTargetEdge)
		h.notifySignalSubs(id, domain.LiveSignalTargetBrowser)
	}
}

// RunSweeper blocks, calling Sweep on interval until ctx is cancelled.
func (h *LivePreviewHub) RunSweeper(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			h.Sweep(now)
		}
	}
}
