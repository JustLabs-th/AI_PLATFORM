package main

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const maxDeepStreamEventLineBytes = 256 << 10

type deepStreamDetection struct {
	SourceID   int             `json:"source_id"`
	OccurredAt *time.Time      `json:"occurred_at,omitempty"`
	Payload    json.RawMessage `json:"payload"`
	// SnapshotPath is set by the v2 ingest process: the full-resolution frame
	// this detection was made on, already written to disk. Deliberately not
	// part of Payload — that is the contract published to ai-service and user
	// Python, and a local filesystem path belongs in neither.
	SnapshotPath string `json:"snapshot_path,omitempty"`
}

// deepStreamEventSink turns one deployment's detections into durable spool
// records. It carries the envelope identity, that deployment's Python logic,
// and its own entry-dedup window.
//
// It is a type rather than a loop body because v2 runs one native process for
// the whole Edge: the ingest manager's stdout carries events for every
// deployment, so the routing layer needs one sink per deployment to hand a
// detection to. v1 still owns exactly one sink fed from its own process's
// stdout, so both runtimes produce byte-identical envelopes.
type deepStreamEventSink struct {
	cfg        *Config
	deployment DeploymentDTO
	manifest   DeepStreamManifest
	filter     *pythonMetadataFilter

	// The Python filter is one subprocess with one stdin/stdout pair, so a
	// deployment handles one detection at a time. Under v2 the caller is a
	// single reader goroutine, but the lock also guards recentEntries against
	// a deployment being re-registered concurrently.
	mu            sync.Mutex
	recentEntries map[string]time.Time
}

func newDeepStreamEventSink(cfg *Config, deployment DeploymentDTO, manifest DeepStreamManifest, filter *pythonMetadataFilter) *deepStreamEventSink {
	return &deepStreamEventSink{
		cfg: cfg, deployment: deployment, manifest: manifest, filter: filter,
		recentEntries: map[string]time.Time{},
	}
}

// cameraKeyFor resolves a detection's source to the camera it came from.
// Matching the SourceID field rather than the slice position matters for v2,
// where source ids are assigned Edge-wide and one deployment's sources are not
// necessarily numbered 0..n-1.
func (s *deepStreamEventSink) cameraKeyFor(sourceID int) (string, bool) {
	for _, source := range s.manifest.Sources {
		if source.SourceID == sourceID {
			return source.CameraKey, true
		}
	}
	return "", false
}

func (s *deepStreamEventSink) cameraKeyForDetection(detection deepStreamDetection) (string, bool) {
	var payload struct {
		CameraKey string `json:"camera_key"`
	}
	if json.Unmarshal(detection.Payload, &payload) == nil && payload.CameraKey != "" {
		for _, source := range s.manifest.Sources {
			if source.CameraKey == payload.CameraKey {
				return payload.CameraKey, true
			}
		}
		return "", false
	}
	return s.cameraKeyFor(detection.SourceID)
}

func (s *deepStreamEventSink) handle(detection deepStreamDetection) error {
	// Native v2 snapshots are temporary exact-frame handoff files. Python may
	// drop most metadata frames; always remove the unclaimed source path. When
	// evidence is requested Enqueue atomically moves it into claims first.
	if detection.SnapshotPath != "" {
		defer os.Remove(detection.SnapshotPath)
	}
	if len(detection.Payload) == 0 || !json.Valid(detection.Payload) {
		log.Printf("[deepstream] discarded invalid event contract")
		return nil
	}
	cameraKey, ok := s.cameraKeyForDetection(detection)
	if !ok {
		log.Printf("[deepstream] discarded event for unknown source %d", detection.SourceID)
		return nil
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	eventID, err := randomUUID()
	if err != nil {
		return err
	}
	occurredAt := time.Now().UTC()
	if detection.OccurredAt != nil {
		occurredAt = detection.OccurredAt.UTC()
	}
	if key := detectionIdentity(cameraKey, detection.Payload); key != "" {
		if previous, seen := s.recentEntries[key]; seen && occurredAt.Sub(previous) < 10*time.Second {
			return nil
		}
		s.recentEntries[key] = occurredAt
		for candidate, seenAt := range s.recentEntries {
			if occurredAt.Sub(seenAt) > 5*time.Minute {
				delete(s.recentEntries, candidate)
			}
		}
	}

	eventType := s.manifest.Event.EventType
	payload := detection.Payload
	var evidence *EvidenceRequest
	if s.filter != nil {
		var metadata map[string]any
		if err := json.Unmarshal(payload, &metadata); err != nil {
			return fmt.Errorf("decode DeepStream metadata: %w", err)
		}
		metadata["occurred_at"] = occurredAt.Format(time.RFC3339Nano)
		payload, err = json.Marshal(metadata)
		if err != nil {
			return err
		}
		var emit bool
		payload, eventType, evidence, emit, err = s.filter.apply(payload, eventType)
		if err != nil {
			return err
		}
		if !emit {
			return nil
		}
	}
	// Per-frame detection metadata is also used by Live AI Overlay and may not
	// carry an exact-frame snapshot. Do not enqueue impossible still work: it
	// previously produced several guaranteed failures per second and obscured
	// the GPU fault that operators actually needed to see. Video evidence can
	// still proceed independently when requested.
	evidence = evidenceSupportedByDetection(evidence, detection.SnapshotPath)

	record := EventSpoolRecord{
		Envelope: EventEnvelope{
			EnvelopeVersion: 1, EventID: eventID, EventType: eventType,
			OccurredAt: occurredAt, ProjectID: s.deployment.ProjectID,
			WorkflowVersionID: s.deployment.WorkflowVersionID, DeploymentID: s.deployment.ID,
			EdgeID: s.deployment.EdgeID, SchemaVersion: s.manifest.Event.SchemaVersion,
			PersistenceMode: s.manifest.Event.PersistenceMode,
			Source:          EventSource{NodeID: s.manifest.Event.NodeID, ToolKey: s.manifest.Event.ToolKey},
			Payload:         payload,
		},
		CreatedAt: time.Now().UTC(),
	}
	if err := writeEventSpoolRecord(filepath.Join(s.cfg.EventSpoolDir, eventID+eventSpoolSuffix), record); err != nil {
		return fmt.Errorf("spool DeepStream event from source %q: %w", cameraKey, err)
	}
	if evidence != nil && gEvidenceManager != nil {
		gEvidenceManager.Enqueue(EvidenceJob{EventID: eventID, CameraKey: cameraKey, OccurredAt: occurredAt,
			Payload: detection.Payload, Request: *evidence, SnapshotPath: detection.SnapshotPath})
	}
	return nil
}

func evidenceSupportedByDetection(request *EvidenceRequest, snapshotPath string) *EvidenceRequest {
	if request == nil {
		return nil
	}
	normalized := *request
	if snapshotPath == "" {
		normalized.Snapshot = false
		normalized.ObjectCrop = false
	}
	if !normalized.Snapshot && !normalized.ObjectCrop && normalized.VideoBeforeSec == 0 && normalized.VideoAfterSec == 0 {
		return nil
	}
	return &normalized
}

// ingestDeepStreamEvents consumes the v1 runtime's stdout as strict
// newline-delimited JSON. The agent owns envelope identity and durable spool
// creation, so the native process never receives API credentials.
func ingestDeepStreamEvents(reader io.Reader, cfg *Config, deployment DeploymentDTO, manifest DeepStreamManifest, filter *pythonMetadataFilter) error {
	sink := newDeepStreamEventSink(cfg, deployment, manifest, filter)
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 64<<10), maxDeepStreamEventLineBytes)
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		// GStreamer and NVIDIA plugins may write startup diagnostics to
		// stdout. Only JSON objects belong to the native event protocol.
		if len(line) == 0 || line[0] != '{' {
			continue
		}
		var detection deepStreamDetection
		if err := json.Unmarshal(line, &detection); err != nil {
			log.Printf("[deepstream] discarded malformed event output")
			continue
		}
		// v1 numbers its own sources 0..n-1, so an out-of-range id is
		// corruption rather than another deployment's event.
		if detection.SourceID < 0 || detection.SourceID >= len(manifest.Sources) {
			log.Printf("[deepstream] discarded invalid event contract")
			continue
		}
		if err := sink.handle(detection); err != nil {
			return err
		}
	}
	return scanner.Err()
}

func detectionIdentity(cameraKey string, payload json.RawMessage) string {
	var value struct {
		TrackID    json.Number `json:"track_id"`
		ZoneID     string      `json:"zone_id"`
		Transition string      `json:"transition"`
	}
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.UseNumber()
	if decoder.Decode(&value) != nil || value.TrackID == "" || value.ZoneID == "" || value.Transition != "entered" {
		return ""
	}
	return cameraKey + "\x00" + value.ZoneID + "\x00" + value.TrackID.String()
}

func randomUUID() (string, error) {
	var value [16]byte
	if _, err := rand.Read(value[:]); err != nil {
		return "", fmt.Errorf("generate event id: %w", err)
	}
	value[6] = (value[6] & 0x0f) | 0x40
	value[8] = (value[8] & 0x3f) | 0x80
	encoded := hex.EncodeToString(value[:])
	return encoded[0:8] + "-" + encoded[8:12] + "-" + encoded[12:16] + "-" + encoded[16:20] + "-" + encoded[20:32], nil
}
