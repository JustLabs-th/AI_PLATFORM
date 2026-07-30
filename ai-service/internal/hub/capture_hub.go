package hub

import "sync"

// CaptureHub is a thread-safe in-process wake signal keyed by edge ID.
// It carries no payload — subscribers re-query the database (ClaimNextPending)
// on wake to avoid stale-payload races. Correctness never depends on this
// hub delivering a notification (callers also fall back to a short poll
// ticker); it only improves latency.
type CaptureHub struct {
	mu   sync.Mutex
	subs map[string][]chan struct{}
}

func NewCaptureHub() *CaptureHub {
	return &CaptureHub{subs: make(map[string][]chan struct{})}
}

// Subscribe returns a channel that is signaled when a capture request may be
// pending for edgeID. Caller must call Unsubscribe when done.
func (h *CaptureHub) Subscribe(edgeID string) chan struct{} {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	h.subs[edgeID] = append(h.subs[edgeID], ch)
	h.mu.Unlock()
	return ch
}

// Unsubscribe removes ch from the subscriber list. It deliberately does not
// close ch: Notify copies the subscriber list and sends outside the lock, so
// a concurrent Unsubscribe+close could race a send-on-closed-channel panic.
// Callers only ever receive from ch once via select (never range over it),
// so leaving it unclosed is safe — it's simply garbage collected once
// dropped.
func (h *CaptureHub) Unsubscribe(edgeID string, ch chan struct{}) {
	h.mu.Lock()
	list := h.subs[edgeID]
	for i, c := range list {
		if c == ch {
			h.subs[edgeID] = append(list[:i], list[i+1:]...)
			break
		}
	}
	if len(h.subs[edgeID]) == 0 {
		delete(h.subs, edgeID)
	}
	h.mu.Unlock()
}

// Notify wakes any subscriber currently waiting for edgeID (non-blocking).
func (h *CaptureHub) Notify(edgeID string) {
	h.mu.Lock()
	list := make([]chan struct{}, len(h.subs[edgeID]))
	copy(list, h.subs[edgeID])
	h.mu.Unlock()
	for _, ch := range list {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}
