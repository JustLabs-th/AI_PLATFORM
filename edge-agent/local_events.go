package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"log"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// LocalEventStore keeps this Edge's own Events for a short window (3 h by
// default) so the Edge display can render dashboards without the backend.
// It is a copy for display only: delivery to the backend is untouched and
// still goes through the spool. Records come from the dispatcher, which reads
// every spool record (DeepStream and Python producers), including ones still
// waiting to be delivered while the network is down.
//
// On disk: one JSONL segment per minute of arrival, deleted once the whole
// minute is older than the retention, plus JPEG thumbnails of claimed
// snapshots. In memory: the same events for querying (at most maxEvents).

const (
	localEventRetention   = 3 * time.Hour
	localEventMaxEvents   = 100_000
	localEventMaxPayload  = 16 << 10
	localThumbnailMaxSide = 320
)

type localEvent struct {
	EventID      string          `json:"event_id"`
	EventType    string          `json:"event_type"`
	DeploymentID string          `json:"deployment_id"`
	OccurredAt   time.Time       `json:"occurred_at"`
	CameraKey    string          `json:"camera_key,omitempty"`
	Payload      json.RawMessage `json:"payload,omitempty"`
}

type LocalEventStore struct {
	dir       string
	retention time.Duration
	now       func() time.Time

	mu     sync.RWMutex
	events []localEvent // arrival order
	seen   map[string]struct{}
	thumbs map[string]struct{}
}

var gLocalEvents *LocalEventStore

func NewLocalEventStore(dir string) (*LocalEventStore, error) {
	s := &LocalEventStore{dir: dir, retention: localEventRetention, now: time.Now,
		seen: map[string]struct{}{}, thumbs: map[string]struct{}{}}
	if err := os.MkdirAll(filepath.Join(dir, "thumbs"), 0o700); err != nil {
		return nil, err
	}
	s.load()
	return s, nil
}

// Record stores one Event, once per event_id. Events already outside the
// window (an old spool backlog) are skipped. persistence_mode "none" keeps no
// payload here either — the Workflow contract said not to retain it.
func (s *LocalEventStore) Record(env EventEnvelope) {
	if s == nil || env.EventID == "" {
		return
	}
	now := s.now()
	if env.OccurredAt.Before(now.Add(-s.retention)) {
		return
	}
	ev := localEvent{EventID: env.EventID, EventType: env.EventType, DeploymentID: env.DeploymentID,
		OccurredAt: env.OccurredAt.UTC(), CameraKey: payloadCameraKey(env.Payload)}
	if env.PersistenceMode != "none" && len(env.Payload) <= localEventMaxPayload && json.Valid(env.Payload) {
		ev.Payload = append(json.RawMessage(nil), env.Payload...)
	}

	s.mu.Lock()
	if _, dup := s.seen[ev.EventID]; dup {
		s.mu.Unlock()
		return
	}
	s.seen[ev.EventID] = struct{}{}
	s.events = append(s.events, ev)
	if len(s.events) > localEventMaxEvents {
		for _, dropped := range s.events[:len(s.events)-localEventMaxEvents] {
			delete(s.seen, dropped.EventID)
		}
		s.events = append([]localEvent(nil), s.events[len(s.events)-localEventMaxEvents:]...)
	}
	s.mu.Unlock()

	line, err := json.Marshal(ev)
	if err != nil {
		return
	}
	path := filepath.Join(s.dir, fmt.Sprintf("seg-%d.jsonl", now.Unix()/60))
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		log.Printf("[local-events] write segment: %v", err)
		return
	}
	_, _ = f.Write(append(line, '\n'))
	_ = f.Close()
}

func payloadCameraKey(payload json.RawMessage) string {
	var p struct {
		CameraKey string `json:"camera_key"`
	}
	_ = json.Unmarshal(payload, &p)
	return p.CameraKey
}

// load restores the window from disk after a restart.
func (s *LocalEventStore) load() {
	paths, _ := filepath.Glob(filepath.Join(s.dir, "seg-*.jsonl"))
	sort.Strings(paths)
	cutoff := s.now().Add(-s.retention)
	for _, path := range paths {
		f, err := os.Open(path)
		if err != nil {
			continue
		}
		scanner := bufio.NewScanner(f)
		scanner.Buffer(make([]byte, 64<<10), localEventMaxPayload+(8<<10))
		for scanner.Scan() {
			var ev localEvent
			if json.Unmarshal(scanner.Bytes(), &ev) != nil || ev.EventID == "" || ev.OccurredAt.Before(cutoff) {
				continue
			}
			if _, dup := s.seen[ev.EventID]; dup {
				continue
			}
			s.seen[ev.EventID] = struct{}{}
			s.events = append(s.events, ev)
		}
		_ = f.Close()
	}
	if entries, err := os.ReadDir(filepath.Join(s.dir, "thumbs")); err == nil {
		for _, e := range entries {
			if id, ok := strings.CutSuffix(e.Name(), ".jpg"); ok {
				s.thumbs[id] = struct{}{}
			}
		}
	}
	s.Prune()
}

// Prune drops everything older than the retention from memory and disk.
func (s *LocalEventStore) Prune() {
	if s == nil {
		return
	}
	now := s.now()
	cutoff := now.Add(-s.retention)
	s.mu.Lock()
	kept := s.events[:0]
	for _, ev := range s.events {
		if ev.OccurredAt.Before(cutoff) {
			delete(s.seen, ev.EventID)
			continue
		}
		kept = append(kept, ev)
	}
	s.events = kept
	s.mu.Unlock()

	// A segment holds arrivals from one minute; delete it once that whole
	// minute is outside the window.
	paths, _ := filepath.Glob(filepath.Join(s.dir, "seg-*.jsonl"))
	for _, path := range paths {
		minute, err := strconv.ParseInt(strings.TrimSuffix(strings.TrimPrefix(filepath.Base(path), "seg-"), ".jsonl"), 10, 64)
		if err == nil && time.Unix((minute+1)*60, 0).Before(cutoff) {
			_ = os.Remove(path)
		}
	}
	thumbDir := filepath.Join(s.dir, "thumbs")
	if entries, err := os.ReadDir(thumbDir); err == nil {
		for _, e := range entries {
			info, err := e.Info()
			if err != nil || !info.ModTime().Before(cutoff) {
				continue
			}
			_ = os.Remove(filepath.Join(thumbDir, e.Name()))
			s.mu.Lock()
			delete(s.thumbs, strings.TrimSuffix(e.Name(), ".jpg"))
			s.mu.Unlock()
		}
	}
}

// RunLocalEventPruner prunes once a minute for the life of the process.
func (s *LocalEventStore) RunPruner(stop <-chan struct{}) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-stop:
			return
		case <-ticker.C:
			s.Prune()
		}
	}
}

// SaveThumbnail stores a small copy of an Event's snapshot for the display.
func (s *LocalEventStore) SaveThumbnail(eventID, snapshotPath string) {
	if s == nil || eventID == "" || strings.ContainsAny(eventID, `/\.`) {
		return
	}
	f, err := os.Open(snapshotPath)
	if err != nil {
		return
	}
	src, err := jpeg.Decode(f)
	_ = f.Close()
	if err != nil {
		return
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, downscale(src, localThumbnailMaxSide), &jpeg.Options{Quality: 80}); err != nil {
		return
	}
	if err := writeFileAtomic(filepath.Join(s.dir, "thumbs", eventID+".jpg"), buf.Bytes(), 0o600); err != nil {
		return
	}
	s.mu.Lock()
	s.thumbs[eventID] = struct{}{}
	s.mu.Unlock()
}

func (s *LocalEventStore) ThumbnailPath(eventID string) (string, bool) {
	if s == nil || strings.ContainsAny(eventID, `/\.`) {
		return "", false
	}
	s.mu.RLock()
	_, ok := s.thumbs[eventID]
	s.mu.RUnlock()
	return filepath.Join(s.dir, "thumbs", eventID+".jpg"), ok
}

// downscale box-averages src so its longer side is at most maxSide.
func downscale(src image.Image, maxSide int) image.Image {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	scale := math.Max(float64(w), float64(h)) / float64(maxSide)
	if scale <= 1 {
		return src
	}
	dw, dh := int(float64(w)/scale), int(float64(h)/scale)
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < dh; y++ {
		sy0, sy1 := b.Min.Y+int(float64(y)*scale), b.Min.Y+int(float64(y+1)*scale)
		for x := 0; x < dw; x++ {
			sx0, sx1 := b.Min.X+int(float64(x)*scale), b.Min.X+int(float64(x+1)*scale)
			var r, g, bl, n uint64
			for sy := sy0; sy < sy1; sy += 2 {
				for sx := sx0; sx < sx1; sx += 2 {
					cr, cg, cb, _ := src.At(sx, sy).RGBA()
					r, g, bl, n = r+uint64(cr), g+uint64(cg), bl+uint64(cb), n+1
				}
			}
			if n == 0 {
				n = 1
			}
			i := dst.PixOffset(x, y)
			dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = uint8(r/n>>8), uint8(g/n>>8), uint8(bl/n>>8), 255
		}
	}
	return dst
}

// --- queries --------------------------------------------------------------

type localFilter struct {
	Field    string `json:"field"`
	Operator string `json:"operator"` // eq | ne | contains
	Value    any    `json:"value"`
}

type localQuery struct {
	EventType    string        `json:"event_type,omitempty"`
	Window       time.Duration `json:"-"`
	Measure      string        `json:"measure"`
	MeasureField string        `json:"measure_field,omitempty"`
	Dimension    string        `json:"dimension,omitempty"`
	TimeBucket   string        `json:"time_bucket,omitempty"` // minute | 5min | 15min | hour
	Filters      []localFilter `json:"filters,omitempty"`
	Limit        int           `json:"limit,omitempty"`
}

type localPoint struct {
	Key   string  `json:"key"`
	Value float64 `json:"value"`
}

var localBuckets = map[string]time.Duration{"minute": time.Minute, "5min": 5 * time.Minute,
	"15min": 15 * time.Minute, "hour": time.Hour}

// fieldValue resolves a dashboard field the same way the backend analytics
// does: event_type, camera_key, or a payload path ("payload.a.b").
func (ev localEvent) fieldValue(field string) (any, bool) {
	switch field {
	case "event_type":
		return ev.EventType, true
	case "camera_key":
		return ev.CameraKey, ev.CameraKey != ""
	}
	if len(ev.Payload) == 0 {
		return nil, false
	}
	var value any
	if json.Unmarshal(ev.Payload, &value) != nil {
		return nil, false
	}
	for _, part := range strings.Split(strings.TrimPrefix(field, "payload."), ".") {
		obj, ok := value.(map[string]any)
		if !ok {
			return nil, false
		}
		if value, ok = obj[part]; !ok {
			return nil, false
		}
	}
	return value, value != nil
}

func valueString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case nil:
		return ""
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	default:
		b, _ := json.Marshal(t)
		return string(b)
	}
}

func (q localQuery) matches(ev localEvent, since time.Time) bool {
	if ev.OccurredAt.Before(since) || (q.EventType != "" && ev.EventType != q.EventType) {
		return false
	}
	for _, f := range q.Filters {
		v, _ := ev.fieldValue(f.Field)
		got, want := valueString(v), valueString(f.Value)
		switch f.Operator {
		case "eq":
			if got != want {
				return false
			}
		case "ne":
			if got == want {
				return false
			}
		case "contains":
			if !strings.Contains(strings.ToLower(got), strings.ToLower(want)) {
				return false
			}
		}
	}
	return true
}

// Analytics answers a KPI/chart widget from the window.
func (s *LocalEventStore) Analytics(q localQuery) ([]localPoint, error) {
	if q.Window <= 0 || q.Window > s.retention {
		q.Window = s.retention
	}
	bucket, bucketed := localBuckets[q.TimeBucket]
	if q.TimeBucket != "" && !bucketed {
		return nil, fmt.Errorf("unsupported time bucket %q on the Edge (use minute, 5min, 15min or hour)", q.TimeBucket)
	}
	switch q.Measure {
	case "", "count", "sum", "avg", "min", "max", "distinct_count":
	default:
		return nil, fmt.Errorf("unsupported measure %q", q.Measure)
	}
	since := s.now().Add(-q.Window)

	type acc struct {
		n, sum, min, max float64
		distinct         map[string]struct{}
	}
	groups := map[string]*acc{}
	s.mu.RLock()
	for _, ev := range s.events {
		if !q.matches(ev, since) {
			continue
		}
		key := "Total"
		if bucketed {
			key = ev.OccurredAt.Truncate(bucket).Format(time.RFC3339)
		} else if q.Dimension != "" {
			v, ok := ev.fieldValue(q.Dimension)
			key = valueString(v)
			if !ok || key == "" {
				key = "Unknown"
			}
		}
		a := groups[key]
		if a == nil {
			a = &acc{min: math.Inf(1), max: math.Inf(-1), distinct: map[string]struct{}{}}
			groups[key] = a
		}
		switch q.Measure {
		case "", "count":
			a.n++
		case "distinct_count":
			if v, ok := ev.fieldValue(q.MeasureField); ok {
				a.distinct[valueString(v)] = struct{}{}
			}
		default:
			v, ok := ev.fieldValue(q.MeasureField)
			num, isNum := numeric(v)
			if !ok || !isNum {
				continue
			}
			a.n++
			a.sum += num
			a.min = math.Min(a.min, num)
			a.max = math.Max(a.max, num)
		}
	}
	s.mu.RUnlock()

	points := make([]localPoint, 0, len(groups))
	for key, a := range groups {
		var value float64
		switch q.Measure {
		case "", "count", "sum":
			value = a.n
			if q.Measure == "sum" {
				value = a.sum
			}
		case "avg":
			if a.n > 0 {
				value = a.sum / a.n
			}
		case "min", "max":
			if a.n > 0 {
				value = a.min
				if q.Measure == "max" {
					value = a.max
				}
			}
		case "distinct_count":
			value = float64(len(a.distinct))
		}
		points = append(points, localPoint{Key: key, Value: value})
	}
	if len(points) == 0 && !bucketed && q.Dimension == "" {
		points = append(points, localPoint{Key: "Total", Value: 0})
	}
	sort.Slice(points, func(i, j int) bool { return points[i].Key < points[j].Key })
	limit := q.Limit
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if len(points) > limit {
		points = points[:limit]
	}
	return points, nil
}

func numeric(v any) (float64, bool) {
	switch t := v.(type) {
	case float64:
		return t, true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(t), 64)
		return f, err == nil
	}
	return 0, false
}

type localEventRow struct {
	localEvent
	HasThumbnail bool `json:"has_thumbnail"`
}

// Latest returns the newest events (newest first) matching the type.
func (s *LocalEventStore) Latest(eventType string, limit int) []localEventRow {
	if limit <= 0 || limit > 200 {
		limit = 10
	}
	since := s.now().Add(-s.retention)
	out := make([]localEventRow, 0, limit)
	s.mu.RLock()
	defer s.mu.RUnlock()
	idx := make([]int, 0, len(s.events))
	for i, ev := range s.events {
		if (eventType == "" || ev.EventType == eventType) && !ev.OccurredAt.Before(since) {
			idx = append(idx, i)
		}
	}
	sort.SliceStable(idx, func(a, b int) bool { return s.events[idx[a]].OccurredAt.After(s.events[idx[b]].OccurredAt) })
	for _, i := range idx {
		if len(out) == limit {
			break
		}
		_, thumb := s.thumbs[s.events[i].EventID]
		out = append(out, localEventRow{localEvent: s.events[i], HasThumbnail: thumb})
	}
	return out
}
