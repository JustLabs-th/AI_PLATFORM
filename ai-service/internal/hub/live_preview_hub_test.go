package hub

import (
	"ai-service/internal/domain"
	"sync"
	"testing"
	"time"
)

func newTestSession(id, projectID, edgeID, cameraID string, now time.Time) domain.LiveSession {
	return domain.LiveSession{
		ID:            id,
		ProjectID:     projectID,
		EdgeID:        edgeID,
		CameraID:      cameraID,
		CameraKey:     "cam1",
		RequestedBy:   "user-1",
		Status:        domain.LiveSessionStatusPending,
		CreatedAt:     now,
		UpdatedAt:     now,
		IdleExpiresAt: now.Add(2 * time.Minute),
		HardExpiresAt: now.Add(15 * time.Minute),
	}
}

func TestCreateSession_RejectsSecondActiveForSameCamera(t *testing.T) {
	h := NewLivePreviewHub(4)
	now := time.Now()

	if _, err := h.CreateSession(newTestSession("s1", "p1", "e1", "cam-1", now)); err != nil {
		t.Fatal(err)
	}
	_, err := h.CreateSession(newTestSession("s2", "p1", "e1", "cam-1", now))
	if err != ErrLiveCameraAlreadyActive {
		t.Fatalf("expected ErrLiveCameraAlreadyActive, got %v", err)
	}
}

func TestCreateSession_AllowsNewSessionAfterPreviousTerminal(t *testing.T) {
	h := NewLivePreviewHub(4)
	now := time.Now()

	s1, err := h.CreateSession(newTestSession("s1", "p1", "e1", "cam-1", now))
	if err != nil {
		t.Fatal(err)
	}
	if err := h.SetStatus(s1.ID, domain.LiveSessionStatusStopped, nil, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := h.CreateSession(newTestSession("s2", "p1", "e1", "cam-1", now)); err != nil {
		t.Fatalf("expected new session to be allowed after previous ended, got %v", err)
	}
}

func TestCreateSession_RejectsOverPerEdgeLimit(t *testing.T) {
	h := NewLivePreviewHub(1)
	now := time.Now()

	if _, err := h.CreateSession(newTestSession("s1", "p1", "e1", "cam-1", now)); err != nil {
		t.Fatal(err)
	}
	_, err := h.CreateSession(newTestSession("s2", "p1", "e1", "cam-2", now))
	if err != ErrLiveCameraAlreadyActive {
		t.Fatalf("expected per-edge limit rejection, got %v", err)
	}
}

func TestClaimNextForEdge_OnlyOnce(t *testing.T) {
	h := NewLivePreviewHub(4)
	now := time.Now()
	if _, err := h.CreateSession(newTestSession("s1", "p1", "e1", "cam-1", now)); err != nil {
		t.Fatal(err)
	}

	first := h.ClaimNextForEdge("e1")
	if first == nil || first.ID != "s1" {
		t.Fatalf("expected to claim s1, got %+v", first)
	}
	second := h.ClaimNextForEdge("e1")
	if second != nil {
		t.Fatalf("expected no second claim, got %+v", second)
	}
}

func TestSetStatus_TerminalReleasesSlots(t *testing.T) {
	h := NewLivePreviewHub(1)
	now := time.Now()
	s1, err := h.CreateSession(newTestSession("s1", "p1", "e1", "cam-1", now))
	if err != nil {
		t.Fatal(err)
	}
	if err := h.SetStatus(s1.ID, domain.LiveSessionStatusFailed, nil, nil); err != nil {
		t.Fatal(err)
	}
	// Slot should be free now — same camera and same edge limit.
	if _, err := h.CreateSession(newTestSession("s2", "p1", "e1", "cam-1", now)); err != nil {
		t.Fatalf("expected slot to be released after terminal SetStatus, got %v", err)
	}
}

func TestSetStatus_RejectsAfterTerminal(t *testing.T) {
	h := NewLivePreviewHub(4)
	now := time.Now()
	s1, _ := h.CreateSession(newTestSession("s1", "p1", "e1", "cam-1", now))
	if err := h.SetStatus(s1.ID, domain.LiveSessionStatusStopped, nil, nil); err != nil {
		t.Fatal(err)
	}
	if err := h.SetStatus(s1.ID, domain.LiveSessionStatusActive, nil, nil); err != ErrLiveSessionTerminal {
		t.Fatalf("expected ErrLiveSessionTerminal, got %v", err)
	}
}

func TestPushFrameAndGetFrame(t *testing.T) {
	h := NewLivePreviewHub(4)
	now := time.Now()
	s1, _ := h.CreateSession(newTestSession("s1", "p1", "e1", "cam-1", now))

	if f := h.GetFrame(s1.ID); f != nil {
		t.Fatalf("expected no frame yet, got %+v", f)
	}
	if err := h.PushFrame(s1.ID, 1, []byte("jpegbytes"), "image/jpeg"); err != nil {
		t.Fatal(err)
	}
	f := h.GetFrame(s1.ID)
	if f == nil || f.Sequence != 1 || string(f.Data) != "jpegbytes" {
		t.Fatalf("unexpected frame: %+v", f)
	}
}

func TestPushFrame_RejectsAfterTerminal(t *testing.T) {
	h := NewLivePreviewHub(4)
	now := time.Now()
	s1, _ := h.CreateSession(newTestSession("s1", "p1", "e1", "cam-1", now))
	_ = h.SetStatus(s1.ID, domain.LiveSessionStatusStopped, nil, nil)

	if err := h.PushFrame(s1.ID, 1, []byte("x"), "image/jpeg"); err != ErrLiveSessionTerminal {
		t.Fatalf("expected ErrLiveSessionTerminal, got %v", err)
	}
}

func TestSubscribeFrame_WokenOnPush(t *testing.T) {
	h := NewLivePreviewHub(4)
	now := time.Now()
	s1, _ := h.CreateSession(newTestSession("s1", "p1", "e1", "cam-1", now))

	ch := h.SubscribeFrame(s1.ID)
	defer h.UnsubscribeFrame(s1.ID, ch)

	go func() {
		_ = h.PushFrame(s1.ID, 1, []byte("x"), "image/jpeg")
	}()

	select {
	case <-ch:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for frame notification")
	}
}

func TestSweep_ExpiresPastDeadlineAndReleasesSlots(t *testing.T) {
	h := NewLivePreviewHub(1)
	now := time.Now()
	s := newTestSession("s1", "p1", "e1", "cam-1", now)
	s.HardExpiresAt = now.Add(-time.Second) // already expired
	if _, err := h.CreateSession(s); err != nil {
		t.Fatal(err)
	}

	h.Sweep(now)

	got, ok := h.GetSession("s1")
	if !ok || got.Status != domain.LiveSessionStatusExpired {
		t.Fatalf("expected expired status, got %+v ok=%v", got, ok)
	}
	if _, err := h.CreateSession(newTestSession("s2", "p1", "e1", "cam-1", now)); err != nil {
		t.Fatalf("expected slot released after sweep, got %v", err)
	}
}

// TestConcurrentProducerConsumer exercises PushFrame/GetFrame/SubscribeFrame
// and ClaimNextForEdge/SetStatus concurrently — run with -race.
func TestConcurrentProducerConsumer(t *testing.T) {
	h := NewLivePreviewHub(8)
	now := time.Now()

	const sessions = 8
	ids := make([]string, sessions)
	for i := 0; i < sessions; i++ {
		id := "s" + string(rune('a'+i))
		ids[i] = id
		if _, err := h.CreateSession(newTestSession(id, "p1", "e1", "cam-"+string(rune('a'+i)), now)); err != nil {
			t.Fatal(err)
		}
	}

	var wg sync.WaitGroup
	stop := make(chan struct{})

	// Producers: push frames rapidly.
	for _, id := range ids {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			var seq uint64
			for {
				select {
				case <-stop:
					return
				default:
				}
				seq++
				_ = h.PushFrame(id, seq, []byte("frame"), "image/jpeg")
				time.Sleep(time.Millisecond)
			}
		}(id)
	}

	// Consumers: subscribe/read/unsubscribe repeatedly.
	for _, id := range ids {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				ch := h.SubscribeFrame(id)
				select {
				case <-ch:
				case <-time.After(10 * time.Millisecond):
				}
				h.UnsubscribeFrame(id, ch)
				_ = h.GetFrame(id)
			}
		}(id)
	}

	// Edge poller: claims + reports state concurrently.
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			select {
			case <-stop:
				return
			default:
			}
			h.ClaimNextForEdge("e1")
			time.Sleep(time.Millisecond)
		}
	}()

	time.Sleep(100 * time.Millisecond)
	close(stop)
	wg.Wait()
}
