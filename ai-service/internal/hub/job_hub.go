package hub

import "sync"

// Event is streamed to WebSocket clients watching a job.
type Event struct {
	Type     string         `json:"type"`               // progress | complete | failed
	Progress int            `json:"progress,omitempty"` // 0–100
	Message  string         `json:"message,omitempty"`
	Metrics  map[string]any `json:"metrics,omitempty"`
	Status   string         `json:"status,omitempty"` // completed | failed
	Error    string         `json:"error,omitempty"`
}

// JobHub is a thread-safe in-process pub/sub hub keyed by job ID.
// Workers publish progress events; WebSocket handlers subscribe to stream them.
type JobHub struct {
	mu   sync.Mutex
	subs map[string][]chan Event
}

func New() *JobHub {
	return &JobHub{subs: make(map[string][]chan Event)}
}

// Subscribe returns a buffered channel that receives events for jobID.
// Caller must call Unsubscribe when done.
func (h *JobHub) Subscribe(jobID string) chan Event {
	ch := make(chan Event, 64)
	h.mu.Lock()
	h.subs[jobID] = append(h.subs[jobID], ch)
	h.mu.Unlock()
	return ch
}

// Unsubscribe removes ch from the subscriber list and closes it.
func (h *JobHub) Unsubscribe(jobID string, ch chan Event) {
	h.mu.Lock()
	list := h.subs[jobID]
	for i, c := range list {
		if c == ch {
			h.subs[jobID] = append(list[:i], list[i+1:]...)
			break
		}
	}
	if len(h.subs[jobID]) == 0 {
		delete(h.subs, jobID)
	}
	h.mu.Unlock()
	close(ch)
}

// Publish broadcasts an event to all subscribers of jobID.
// Slow subscribers are skipped (non-blocking send).
func (h *JobHub) Publish(jobID string, e Event) {
	h.mu.Lock()
	list := make([]chan Event, len(h.subs[jobID]))
	copy(list, h.subs[jobID])
	h.mu.Unlock()
	for _, ch := range list {
		select {
		case ch <- e:
		default:
		}
	}
}
