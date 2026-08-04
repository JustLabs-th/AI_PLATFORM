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
	"path/filepath"
	"time"
)

const maxDeepStreamEventLineBytes = 256 << 10

type deepStreamDetection struct {
	SourceID   int             `json:"source_id"`
	OccurredAt *time.Time      `json:"occurred_at,omitempty"`
	Payload    json.RawMessage `json:"payload"`
}

// ingestDeepStreamEvents consumes the native runtime's stdout as strict
// newline-delimited JSON. The agent owns envelope identity and durable spool
// creation, so the native process never receives API credentials.
func ingestDeepStreamEvents(reader io.Reader, cfg *Config, deployment DeploymentDTO, manifest DeepStreamManifest, filter *pythonMetadataFilter) error {
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 64<<10), maxDeepStreamEventLineBytes)
	recentEntries := make(map[string]time.Time)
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
		if detection.SourceID < 0 || detection.SourceID >= len(manifest.Sources) || len(detection.Payload) == 0 || !json.Valid(detection.Payload) {
			log.Printf("[deepstream] discarded invalid event contract")
			continue
		}
		eventID, err := randomUUID()
		if err != nil {
			return err
		}
		occurredAt := time.Now().UTC()
		if detection.OccurredAt != nil {
			occurredAt = detection.OccurredAt.UTC()
		}
		source := manifest.Sources[detection.SourceID]
		if key := detectionIdentity(source.CameraKey, detection.Payload); key != "" {
			if previous, ok := recentEntries[key]; ok && occurredAt.Sub(previous) < 10*time.Second {
				continue
			}
			recentEntries[key] = occurredAt
			for candidate, seenAt := range recentEntries {
				if occurredAt.Sub(seenAt) > 5*time.Minute {
					delete(recentEntries, candidate)
				}
			}
		}
		eventType := manifest.Event.EventType
		payload := detection.Payload
		var evidence *EvidenceRequest
		if filter != nil {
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
			payload, eventType, evidence, emit, err = filter.apply(payload, eventType)
			if err != nil {
				return err
			}
			if !emit {
				continue
			}
		}
		record := EventSpoolRecord{
			Envelope: EventEnvelope{
				EnvelopeVersion: 1, EventID: eventID, EventType: eventType,
				OccurredAt: occurredAt, ProjectID: deployment.ProjectID,
				WorkflowVersionID: deployment.WorkflowVersionID, DeploymentID: deployment.ID,
				EdgeID: deployment.EdgeID, SchemaVersion: manifest.Event.SchemaVersion,
				PersistenceMode: manifest.Event.PersistenceMode,
				Source:          EventSource{NodeID: manifest.Event.NodeID, ToolKey: manifest.Event.ToolKey},
				Payload:         payload,
			},
			CreatedAt: time.Now().UTC(),
		}
		if err := writeEventSpoolRecord(filepath.Join(cfg.EventSpoolDir, eventID+eventSpoolSuffix), record); err != nil {
			return fmt.Errorf("spool DeepStream event from source %q: %w", source.CameraKey, err)
		}
		if evidence != nil && gEvidenceManager != nil {
			gEvidenceManager.Enqueue(EvidenceJob{EventID: eventID, CameraKey: source.CameraKey, OccurredAt: occurredAt, Payload: detection.Payload, Request: *evidence})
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
