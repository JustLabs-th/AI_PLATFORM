package main

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestIngestDeepStreamEventsEnrichesAndSpoolsEnvelope(t *testing.T) {
	dir := t.TempDir()
	occurred := "2026-08-03T10:00:00Z"
	input := `{"source_id":1,"occurred_at":"` + occurred + `","payload":{"track_id":42,"camera_key":"cam-b","zone_id":"entry"}}` + "\n"
	manifest := DeepStreamManifest{
		Sources: []DeepStreamSource{{SourceID: 0, CameraKey: "cam-a"}, {SourceID: 1, CameraKey: "cam-b"}},
		Event:   DeepStreamEvent{NodeID: "event-node", ToolKey: "event-1", EventType: "traffic.vehicle_entered_zone", SchemaVersion: 1, PersistenceMode: "full_payload"},
	}
	d := DeploymentDTO{ID: "dep-1", ProjectID: "project-1", WorkflowVersionID: "version-1", EdgeID: "edge-1"}
	if err := ingestDeepStreamEvents(strings.NewReader(input), &Config{EventSpoolDir: dir}, d, manifest, nil); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Fatalf("expected one spool record: entries=%d err=%v", len(entries), err)
	}
	record, err := readEventSpoolRecord(dir + string(os.PathSeparator) + entries[0].Name())
	if err != nil {
		t.Fatal(err)
	}
	if record.Envelope.EventType != manifest.Event.EventType || record.Envelope.DeploymentID != d.ID {
		t.Fatalf("unexpected envelope: %#v", record.Envelope)
	}
	wantTime, _ := time.Parse(time.RFC3339, occurred)
	if !record.Envelope.OccurredAt.Equal(wantTime) || !strings.Contains(string(record.Envelope.Payload), `"track_id":42`) {
		t.Fatalf("unexpected time or payload: %#v", record.Envelope)
	}
}

func TestIngestDeepStreamEventsDiscardsMalformedLines(t *testing.T) {
	dir := t.TempDir()
	manifest := DeepStreamManifest{Sources: []DeepStreamSource{{SourceID: 0}}, Event: DeepStreamEvent{EventType: "traffic.event"}}
	input := "not-json\n" + `{"source_id":99,"payload":{}}` + "\n"
	if err := ingestDeepStreamEvents(strings.NewReader(input), &Config{EventSpoolDir: dir}, DeploymentDTO{}, manifest, nil); err != nil {
		t.Fatal(err)
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 0 {
		t.Fatalf("expected no spool records, got %d", len(entries))
	}
}

func TestDeepStreamEventSinkRemovesTemporarySnapshotAfterHandoff(t *testing.T) {
	dir := t.TempDir()
	snapshot := dir + string(os.PathSeparator) + "frame.jpg"
	if err := os.WriteFile(snapshot, []byte("temporary-frame"), 0o600); err != nil {
		t.Fatal(err)
	}
	sink := newDeepStreamEventSink(
		&Config{EventSpoolDir: dir},
		DeploymentDTO{ID: "dep"},
		DeepStreamManifest{
			Sources: []DeepStreamSource{{SourceID: 0, CameraKey: "cam1"}},
			Event:   DeepStreamEvent{EventType: "traffic.detection", SchemaVersion: 1},
		},
		nil,
	)
	if err := sink.handle(deepStreamDetection{SourceID: 0, Payload: []byte(`{"camera_key":"cam1"}`), SnapshotPath: snapshot}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(snapshot); !os.IsNotExist(err) {
		t.Fatalf("temporary snapshot was not removed: %v", err)
	}
}

func TestEvidenceSupportedByDetectionDropsUnavailableStills(t *testing.T) {
	request := &EvidenceRequest{Snapshot: true, ObjectCrop: true}
	if got := evidenceSupportedByDetection(request, ""); got != nil {
		t.Fatalf("still-only request without an exact frame must be dropped: %+v", got)
	}
	if !request.Snapshot || !request.ObjectCrop {
		t.Fatal("normalization mutated the caller's request")
	}
}

func TestEvidenceSupportedByDetectionKeepsVideoWithoutSnapshot(t *testing.T) {
	request := &EvidenceRequest{Snapshot: true, ObjectCrop: true, VideoBeforeSec: 3}
	got := evidenceSupportedByDetection(request, "")
	if got == nil || got.Snapshot || got.ObjectCrop || got.VideoBeforeSec != 3 {
		t.Fatalf("expected video request with unavailable stills removed: %+v", got)
	}
}
