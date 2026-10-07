package main

import (
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func newTestLocalStore(t *testing.T, now *time.Time) *LocalEventStore {
	t.Helper()
	s, err := NewLocalEventStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.now = func() time.Time { return *now }
	return s
}

func testEnvelope(id string, at time.Time, payload string) EventEnvelope {
	return EventEnvelope{EventID: id, EventType: "sizemark.read", DeploymentID: "dep-1",
		OccurredAt: at, PersistenceMode: "full_payload", Payload: json.RawMessage(payload)}
}

func TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk(t *testing.T) {
	now := time.Date(2026, 9, 29, 12, 0, 0, 0, time.UTC)
	s := newTestLocalStore(t, &now)
	s.Record(testEnvelope("old", now.Add(-10*time.Minute), `{"text":"A"}`))
	s.Record(testEnvelope("new", now, `{"text":"B"}`))

	now = now.Add(localEventRetention + 5*time.Minute) // "old" and "new" both expire
	s.Record(testEnvelope("fresh", now, `{"text":"C"}`))
	s.Prune()

	if rows := s.Latest("", 50); len(rows) != 1 || rows[0].EventID != "fresh" {
		t.Fatalf("memory must hold only the last %s, got %+v", localEventRetention, rows)
	}
	segments, _ := filepath.Glob(filepath.Join(s.dir, "seg-*.jsonl"))
	if len(segments) != 1 {
		t.Fatalf("expired segments must be deleted from disk, found %v", segments)
	}
	// A restart reloads exactly what is still inside the window.
	reloaded, err := NewLocalEventStore(s.dir)
	if err != nil {
		t.Fatal(err)
	}
	reloaded.now = func() time.Time { return now }
	reloaded.Prune()
	if rows := reloaded.Latest("", 50); len(rows) != 1 || rows[0].EventID != "fresh" {
		t.Fatalf("restart must restore the window only, got %+v", rows)
	}
}

func TestLocalEventStoreSkipsBacklogOutsideWindowAndDuplicates(t *testing.T) {
	now := time.Date(2026, 9, 29, 12, 0, 0, 0, time.UTC)
	s := newTestLocalStore(t, &now)
	s.Record(testEnvelope("ancient", now.Add(-localEventRetention-time.Minute), `{}`))
	s.Record(testEnvelope("e1", now, `{}`))
	s.Record(testEnvelope("e1", now, `{}`)) // dispatcher re-reads records while retrying
	if rows := s.Latest("", 50); len(rows) != 1 || rows[0].EventID != "e1" {
		t.Fatalf("expected only e1 once, got %+v", rows)
	}
}

func TestLocalEventStoreHonoursPersistenceNone(t *testing.T) {
	now := time.Now().UTC()
	s := newTestLocalStore(t, &now)
	env := testEnvelope("private", now, `{"camera_key":"cam01","text":"SECRET"}`)
	env.PersistenceMode = "none"
	s.Record(env)
	rows := s.Latest("", 1)
	if len(rows) != 1 || len(rows[0].Payload) != 0 || rows[0].CameraKey != "cam01" {
		t.Fatalf("persistence none must keep no payload (camera key only), got %+v", rows)
	}
	data, _ := os.ReadFile(filepath.Join(s.dir, "seg-"+itoa(now.Unix()/60)+".jsonl"))
	if len(data) == 0 || strings.Contains(string(data), "SECRET") {
		t.Fatalf("payload must not reach disk either: %q", data)
	}
}

func TestLocalEventAnalyticsMatchesDashboardSemantics(t *testing.T) {
	now := time.Date(2026, 9, 29, 12, 30, 0, 0, time.UTC)
	s := newTestLocalStore(t, &now)
	reads := []struct{ text, cam string }{{"5F1", "cam01"}, {"5F1", "cam01"}, {"Q7", "cam01"}, {"Q7", "cam02"}}
	for i, r := range reads {
		s.Record(testEnvelope(itoa(int64(i)), now.Add(-time.Duration(i)*time.Minute),
			`{"camera_key":"`+r.cam+`","text":"`+r.text+`","chars":`+itoa(int64(i+1))+`}`))
	}

	total, _ := s.Analytics(localQuery{Measure: "count"})
	if len(total) != 1 || total[0].Value != 4 {
		t.Fatalf("KPI count = %+v, want 4", total)
	}
	byText, _ := s.Analytics(localQuery{Measure: "count", Dimension: "payload.text"})
	if len(byText) != 2 || byText[0] != (localPoint{"5F1", 2}) || byText[1] != (localPoint{"Q7", 2}) {
		t.Fatalf("group by text = %+v", byText)
	}
	filtered, _ := s.Analytics(localQuery{Measure: "sum", MeasureField: "payload.chars",
		Filters: []localFilter{{Field: "camera_key", Operator: "eq", Value: "cam01"}}})
	if filtered[0].Value != 1+2+3 {
		t.Fatalf("sum of chars on cam01 = %+v, want 6", filtered)
	}
	empty, _ := s.Analytics(localQuery{Measure: "count", EventType: "nothing.here"})
	if len(empty) != 1 || empty[0].Value != 0 {
		t.Fatalf("a KPI with no matches must read 0, got %+v", empty)
	}
	if _, err := s.Analytics(localQuery{Measure: "count", TimeBucket: "day"}); err == nil {
		t.Fatal("a day bucket cannot exist in a 3 h window and must be rejected")
	}
	buckets, _ := s.Analytics(localQuery{Measure: "count", TimeBucket: "minute"})
	if len(buckets) != 4 {
		t.Fatalf("minute buckets = %+v, want 4", buckets)
	}
}

// The display must keep showing events while the backend is unreachable.
type failingSender struct{}

func (failingSender) SetBase(string) {}
func (failingSender) IngestEvent(*Config, EventEnvelope) (*EventIngestResult, error) {
	return nil, errors.New("network down")
}

func TestDispatcherRecordsLocallyEvenWhenDeliveryFails(t *testing.T) {
	now := time.Now().UTC()
	store := newTestLocalStore(t, &now)
	saved := gLocalEvents
	gLocalEvents = store
	defer func() { gLocalEvents = saved }()

	spool := t.TempDir()
	if err := writeEventSpoolRecord(filepath.Join(spool, "e-offline"+eventSpoolSuffix),
		EventSpoolRecord{Envelope: testEnvelope("e-offline", now, `{"text":"X"}`), CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := dispatchEventBatch(failingSender{}, &Config{EventSpoolDir: spool}, 10, now); err != nil {
		t.Fatal(err)
	}
	if rows := store.Latest("", 5); len(rows) != 1 || rows[0].EventID != "e-offline" {
		t.Fatalf("undelivered event must still be recorded locally, got %+v", rows)
	}
	if _, err := os.Stat(filepath.Join(spool, "e-offline"+eventSpoolSuffix)); err != nil {
		t.Fatalf("the spool record must stay for retry: %v", err)
	}
}

func TestSaveThumbnailDownscales(t *testing.T) {
	now := time.Now()
	s := newTestLocalStore(t, &now)
	img := image.NewRGBA(image.Rect(0, 0, 1600, 1120))
	for i := range img.Pix {
		img.Pix[i] = 200
	}
	img.Set(0, 0, color.Black)
	src := filepath.Join(t.TempDir(), "snap.jpg")
	f, _ := os.Create(src)
	_ = jpeg.Encode(f, img, nil)
	_ = f.Close()

	s.SaveThumbnail("evt-1", src)
	path, ok := s.ThumbnailPath("evt-1")
	if !ok {
		t.Fatal("thumbnail not recorded")
	}
	tf, _ := os.Open(path)
	defer tf.Close()
	cfg, err := jpeg.DecodeConfig(tf)
	if err != nil || cfg.Width != localThumbnailMaxSide || cfg.Height != 224 {
		t.Fatalf("thumbnail size = %dx%d (%v), want %dx224", cfg.Width, cfg.Height, err, localThumbnailMaxSide)
	}
	if _, ok := s.ThumbnailPath("../../etc/passwd"); ok {
		t.Fatal("path-like event ids must be refused")
	}
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }
