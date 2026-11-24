package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// One page owns one socket, regardless of its number of preview widgets.
// The existing SSE/POST handlers remain available for older clients.
func handleLocalLiveSocket(w http.ResponseWriter, r *http.Request) {
	serveLocalLiveSocket(w, r, handleLocalLiveStream, handleLocalLiveSignal)
}

type localLiveSocketMessage struct {
	Kind       string `json:"kind"`
	Key        string `json:"key"`
	Camera     string `json:"camera"`
	Mode       string `json:"mode"`
	Deployment string `json:"deployment"`
	localLiveSignal
}

type localLiveSocketEvent struct {
	Key   string          `json:"key"`
	Event string          `json:"event"`
	Data  json.RawMessage `json:"data"`
}

type localLiveSocketStream struct {
	cancel context.CancelFunc
	done   chan struct{}
	mu     sync.Mutex
	id     string
}

func serveLocalLiveSocket(w http.ResponseWriter, r *http.Request, stream, signal http.HandlerFunc) {
	// The default origin check allows same-host browser clients, including the
	// public local monitor, but rejects cross-site WebSocket requests.
	upgrader := websocket.Upgrader{HandshakeTimeout: 5 * time.Second}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	out := make(chan localLiveSocketEvent, 256)
	writerDone := make(chan struct{})
	streams := map[string]*localLiveSocketStream{}
	defer func() {
		cancel()
		conn.Close()
		for _, s := range streams {
			s.cancel()
		}
		for _, s := range streams {
			<-s.done
		}
		<-writerDone
	}()

	emit := func(event localLiveSocketEvent) {
		select {
		case <-ctx.Done():
		case out <- event:
		default:
			// A slow monitor may lose an overlay, never an offer/ICE message.
			if event.Event != "overlay" {
				cancel()
				conn.Close()
			}
		}
	}
	fail := func(key, message string) {
		data, _ := json.Marshal(map[string]string{"error": message})
		emit(localLiveSocketEvent{Key: key, Event: "failure", Data: data})
	}
	go func() {
		defer close(writerDone)
		defer cancel()
		defer conn.Close() // unblock the reader if writes or heartbeats fail
		tick := time.NewTicker(20 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case event := <-out:
				conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if err := conn.WriteJSON(event); err != nil {
					return
				}
			case <-tick.C:
				if err := conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)); err != nil {
					return
				}
			}
		}
	}()
	conn.SetReadLimit(256 << 10)
	conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(60 * time.Second)) })
	for {
		var msg localLiveSocketMessage
		if err := conn.ReadJSON(&msg); err != nil {
			return
		}
		if msg.Key == "" || len(msg.Key) > 128 {
			fail(msg.Key, "invalid preview key")
			continue
		}
		s := streams[msg.Key]
		switch msg.Kind {
		case "start":
			if s != nil {
				s.cancel()
				<-s.done
				delete(streams, msg.Key)
			}
			if len(streams) >= maxLocalLiveSessions {
				fail(msg.Key, "too many local live views")
				continue
			}
			streamCtx, stop := context.WithCancel(ctx)
			s = &localLiveSocketStream{cancel: stop, done: make(chan struct{})}
			streams[msg.Key] = s
			query := url.Values{"camera": {msg.Camera}, "mode": {msg.Mode}, "deployment": {msg.Deployment}}
			req := r.Clone(streamCtx)
			req.URL = &url.URL{Path: "/api/live/stream", RawQuery: query.Encode()}
			go func(key string, s *localLiveSocketStream, req *http.Request) {
				defer close(s.done)
				defer s.cancel()
				writer := &localLiveSocketResponse{header: http.Header{}, emit: func(kind string, data json.RawMessage) {
					if kind == "session" {
						var session struct {
							ID string `json:"id"`
						}
						if json.Unmarshal(data, &session) == nil {
							s.mu.Lock()
							s.id = session.ID
							s.mu.Unlock()
						}
					}
					emit(localLiveSocketEvent{Key: key, Event: kind, Data: data})
				}}
				stream(writer, req)
			}(msg.Key, s, req)
		case "stop":
			if s != nil {
				s.cancel()
				<-s.done
				delete(streams, msg.Key)
			}
		case "answer", "ice":
			if s == nil {
				fail(msg.Key, "preview is not owned by this connection")
				continue
			}
			s.mu.Lock()
			id := s.id
			s.mu.Unlock()
			if id == "" {
				fail(msg.Key, "preview has not started")
				continue
			}
			msg.localLiveSignal.Kind = msg.Kind
			data, _ := json.Marshal(msg.localLiveSignal)
			signalCtx, stop := context.WithTimeout(ctx, 5*time.Second)
			req := r.Clone(signalCtx)
			req.Method = http.MethodPost
			req.Body = io.NopCloser(bytes.NewReader(data))
			req.SetPathValue("id", id)
			rec := &localLiveSocketResponse{header: http.Header{}}
			signal(rec, req)
			stop()
			if rec.status >= 400 {
				fail(msg.Key, "runtime rejected preview signalling")
			}
		default:
			fail(msg.Key, "unsupported preview message")
		}
	}
}

// Adapt the existing local SSE lifecycle to socket events. No extra HTTP
// connection or native camera owner is created by this adapter.
type localLiveSocketResponse struct {
	header http.Header
	status int
	emit   func(string, json.RawMessage)
}

func (w *localLiveSocketResponse) Header() http.Header    { return w.header }
func (w *localLiveSocketResponse) WriteHeader(status int) { w.status = status }
func (w *localLiveSocketResponse) Flush()                 {}
func (w *localLiveSocketResponse) Write(p []byte) (int, error) {
	if w.emit != nil && bytes.HasPrefix(p, []byte("event: ")) {
		lines := strings.SplitN(string(p), "\n", 3)
		if len(lines) >= 2 && strings.HasPrefix(lines[1], "data: ") {
			w.emit(strings.TrimPrefix(lines[0], "event: "), json.RawMessage(strings.TrimPrefix(lines[1], "data: ")))
		}
	}
	return len(p), nil
}
