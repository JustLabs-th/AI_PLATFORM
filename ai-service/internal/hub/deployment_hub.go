package hub

import "sync"

// DeploymentHub is a thread-safe in-process wake signal keyed by edge ID. It
// carries no payload — subscribers re-query the database (ListDeploymentsByEdge)
// on wake to avoid stale-payload races. Correctness never depends on this hub
// delivering a notification (callers also fall back to a short poll ticker);
// it only improves latency.
type DeploymentHub struct {
	mu   sync.Mutex
	subs map[string][]chan struct{}
}

func NewDeploymentHub() *DeploymentHub {
	return &DeploymentHub{subs: make(map[string][]chan struct{})}
}

// Subscribe returns a channel that is signaled when edgeID's desired
// deployment state may have changed. Caller must call Unsubscribe when done.
func (h *DeploymentHub) Subscribe(edgeID string) chan struct{} {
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
func (h *DeploymentHub) Unsubscribe(edgeID string, ch chan struct{}) {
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
func (h *DeploymentHub) Notify(edgeID string) {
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
