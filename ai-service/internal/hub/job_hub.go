package hub

import (
	"sync"
	"time"
)

// Event is streamed to WebSocket clients watching a job.
type Event struct {
	Type      string         `json:"type"`               // progress | complete | failed
	Progress  int            `json:"progress,omitempty"` // 0–100
	Message   string         `json:"message,omitempty"`
	Metrics   map[string]any `json:"metrics,omitempty"`
	Status    string         `json:"status,omitempty"` // completed | failed
	Error     string         `json:"error,omitempty"`
	Timestamp time.Time      `json:"timestamp,omitempty"`
}

// JobHub is a thread-safe in-process pub/sub hub keyed by job ID.
// Workers publish progress events; WebSocket handlers subscribe to stream them.
type JobHub struct {
	mu           sync.Mutex
	subs         map[string][]chan Event
	history      map[string][]Event
	historyLimit int
}

func New() *JobHub {
	return &JobHub{subs: make(map[string][]chan Event), history: make(map[string][]Event)}
}

// NewRetained creates a hub that replays the most recent events to new
// subscribers. Deployment terminals use this so opening the tab after deploy
// still shows the Edge's earlier build/start messages.
func NewRetained(limit int) *JobHub {
	if limit < 1 {
		limit = 1
	}
	return &JobHub{subs: make(map[string][]chan Event), history: make(map[string][]Event), historyLimit: limit}
}

// Subscribe returns a buffered channel that receives events for jobID.
// Caller must call Unsubscribe when done.
func (h *JobHub) Subscribe(jobID string) chan Event {
	capacity := 64
	h.mu.Lock()
	if len(h.history[jobID])+16 > capacity {
		capacity = len(h.history[jobID]) + 16
	}
	ch := make(chan Event, capacity)
	for _, event := range h.history[jobID] {
		ch <- event
	}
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
	if e.Timestamp.IsZero() {
		e.Timestamp = time.Now().UTC()
	}
	if h.historyLimit > 0 {
		h.history[jobID] = append(h.history[jobID], e)
		if excess := len(h.history[jobID]) - h.historyLimit; excess > 0 {
			h.history[jobID] = append([]Event(nil), h.history[jobID][excess:]...)
		}
	}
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
