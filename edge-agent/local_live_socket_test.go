package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// Eight previews and their return signalling must share one connection. Unlike
// separate SSE requests, this also works with a browser's six HTTP/1 slots.
func TestLocalLiveSocketMultiplexesEightPreviews(t *testing.T) {
	var mu sync.Mutex
	active, stopped, signals := 0, 0, 0
	run := func(w http.ResponseWriter, r *http.Request) {
		key := r.URL.Query().Get("camera")
		mu.Lock()
		active++
		mu.Unlock()
		fmt.Fprintf(w, "event: session\ndata: {\"id\":%q}\n\n", key)
		fmt.Fprintf(w, "event: offer\ndata: {\"sdp\":\"test-offer\"}\n\n")
		<-r.Context().Done()
		mu.Lock()
		stopped++
		mu.Unlock()
	}
	signal := func(w http.ResponseWriter, r *http.Request) {
		var msg localLiveSignal
		if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
			t.Error(err)
		}
		if r.PathValue("id") == "" || msg.Kind != "answer" || msg.SDP != "test-answer" {
			t.Errorf("incorrect return signalling: id=%q kind=%q", r.PathValue("id"), msg.Kind)
		}
		mu.Lock()
		signals++
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		serveLocalLiveSocket(w, r, run, signal)
	}))
	defer srv.Close()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	for i := 0; i < 8; i++ {
		if err := conn.WriteJSON(map[string]any{"kind": "start", "key": fmt.Sprint(i), "camera": fmt.Sprint(i), "mode": "ai", "deployment": "deployment"}); err != nil {
			t.Fatal(err)
		}
	}
	offers := map[string]bool{}
	for len(offers) < 8 {
		var event struct {
			Key   string `json:"key"`
			Event string `json:"event"`
		}
		if err := conn.ReadJSON(&event); err != nil {
			t.Fatal(err)
		}
		if event.Event == "offer" {
			offers[event.Key] = true
			if err := conn.WriteJSON(map[string]string{"kind": "answer", "key": event.Key, "sdp": "test-answer"}); err != nil {
				t.Fatal(err)
			}
		}
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		mu.Lock()
		count := signals
		mu.Unlock()
		if count == 8 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("only %d of eight answers reached the runtime", count)
		}
		time.Sleep(time.Millisecond)
	}
	conn.Close()
	for {
		mu.Lock()
		a, s := active, stopped
		mu.Unlock()
		if a == 8 && s == 8 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("disconnect did not release all previews: active=%d stopped=%d", a, s)
		}
		time.Sleep(time.Millisecond)
	}
}

func TestLocalLiveSocketRejectsCrossOrigin(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(handleLocalLiveSocket))
	defer srv.Close()
	conn, resp, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http"), http.Header{"Origin": {"http://untrusted.example"}})
	if conn != nil {
		conn.Close()
	}
	if err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("cross-origin upgrade must be rejected: response=%v error=%v", resp, err)
	}
}
