package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type fakeEventSender struct {
	result *EventIngestResult
	err    error
	base   string
	token  string
	sent   []string
}

func (s *fakeEventSender) SetBase(base string) {
	s.base = base
}

func (s *fakeEventSender) IngestEvent(cfg *Config, envelope EventEnvelope) (*EventIngestResult, error) {
	s.token = cfg.APIToken
	s.sent = append(s.sent, envelope.EventID)
	return s.result, s.err
}

func TestDispatchEventBatchAcknowledgesAndRemovesRecord(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "event-1"+eventSpoolSuffix)
	if err := writeEventSpoolRecord(path, testSpoolRecord()); err != nil {
		t.Fatal(err)
	}
	sender := &fakeEventSender{result: &EventIngestResult{EventID: "event-1", Accepted: true}}
	cfg := &Config{FileConfig: FileConfig{ServerURL: "https://ai-service"}, APIToken: "edge-token", EventSpoolDir: dir}
	if err := dispatchEventBatch(sender, cfg, 10, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if sender.token != "edge-token" || sender.base != cfg.ServerURL {
		t.Fatalf("sender context not updated: %#v", sender)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("acknowledged event remained in spool")
	}
}

func TestDispatchEventBatchPersistsRetryState(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "event-1"+eventSpoolSuffix)
	if err := writeEventSpoolRecord(path, testSpoolRecord()); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	cfg := &Config{FileConfig: FileConfig{ServerURL: "https://ai-service"}, APIToken: "edge-token", EventSpoolDir: dir}
	sender := &fakeEventSender{err: &HTTPError{StatusCode: 503, Message: "temporary"}}
	if err := dispatchEventBatch(sender, cfg, 10, now); err != nil {
		t.Fatal(err)
	}
	record, err := readEventSpoolRecord(path)
	if err != nil {
		t.Fatal(err)
	}
	if record.Attempts != 1 || record.NextAttemptAt == nil || !record.NextAttemptAt.After(now) {
		t.Fatalf("retry state not persisted: %#v", record)
	}
}

func TestDispatchEventBatchRetriesContractRejection(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "event-1"+eventSpoolSuffix)
	if err := writeEventSpoolRecord(path, testSpoolRecord()); err != nil {
		t.Fatal(err)
	}
	cfg := &Config{FileConfig: FileConfig{ServerURL: "https://ai-service"}, APIToken: "edge-token", EventSpoolDir: dir}
	sender := &fakeEventSender{err: &HTTPError{StatusCode: 422, Message: "contract mismatch"}}
	if err := dispatchEventBatch(sender, cfg, 10, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	record, err := readEventSpoolRecord(path)
	if err != nil {
		t.Fatal(err)
	}
	if record.Attempts != 1 || record.NextAttemptAt == nil {
		t.Fatalf("422 rejection was not scheduled for retry: %#v", record)
	}
}

func TestDispatchEventBatchDropsOnlyMalformedEnvelopeResponse(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "event-1"+eventSpoolSuffix)
	if err := writeEventSpoolRecord(path, testSpoolRecord()); err != nil {
		t.Fatal(err)
	}
	cfg := &Config{FileConfig: FileConfig{ServerURL: "https://ai-service"}, APIToken: "edge-token", EventSpoolDir: dir}
	sender := &fakeEventSender{err: &HTTPError{StatusCode: 400, Message: "bad envelope"}}
	if err := dispatchEventBatch(sender, cfg, 10, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("syntactically invalid envelope was retained")
	}
}

func TestBackoffRecordsDoNotConsumeDispatchLimit(t *testing.T) {
	dir := t.TempDir()
	now := time.Now().UTC()
	for index := 0; index < 3; index++ {
		record := testSpoolRecord()
		record.Envelope.EventID = "backoff-" + string(rune('a'+index))
		next := now.Add(time.Hour)
		record.NextAttemptAt = &next
		if err := writeEventSpoolRecord(filepath.Join(dir, record.Envelope.EventID+eventSpoolSuffix), record); err != nil {
			t.Fatal(err)
		}
	}
	ready := testSpoolRecord()
	ready.Envelope.EventID = "ready-event"
	if err := writeEventSpoolRecord(filepath.Join(dir, "ready-event"+eventSpoolSuffix), ready); err != nil {
		t.Fatal(err)
	}
	cfg := &Config{FileConfig: FileConfig{ServerURL: "https://ai-service"}, APIToken: "edge-token", EventSpoolDir: dir}
	sender := &fakeEventSender{result: &EventIngestResult{Accepted: true}}
	if err := dispatchEventBatch(sender, cfg, 1, now); err != nil {
		t.Fatal(err)
	}
	if len(sender.sent) != 1 || sender.sent[0] != "ready-event" {
		t.Fatalf("ready event was starved by backoff records: %v", sender.sent)
	}
}

func TestEventSpoolStatusExposesMetadataOnly(t *testing.T) {
	dir := t.TempDir()
	record := testSpoolRecord()
	record.Attempts = 2
	if err := writeEventSpoolRecord(filepath.Join(dir, "event-1"+eventSpoolSuffix), record); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	status := EventDeliveryStatus{}
	for _, entry := range entries {
		if !strings.HasSuffix(entry.Name(), eventSpoolSuffix) {
			continue
		}
		stored, readErr := readEventSpoolRecord(filepath.Join(dir, entry.Name()))
		if readErr != nil {
			t.Fatal(readErr)
		}
		addEventSpoolStatus(&status, stored, entry)
	}
	if status.SpoolDepth != 1 || status.SpoolBytes == 0 || status.Retrying != 1 || status.OldestOccurredAt == nil {
		t.Fatalf("unexpected status: %#v", status)
	}
}

func testSpoolRecord() EventSpoolRecord {
	return EventSpoolRecord{
		Envelope: EventEnvelope{
			EnvelopeVersion:   1,
			EventID:           "event-1",
			EventType:         "safety.person_detected",
			OccurredAt:        time.Now().UTC(),
			ProjectID:         "project-1",
			WorkflowVersionID: "version-1",
			DeploymentID:      "deployment-1",
			EdgeID:            "edge-1",
			SchemaVersion:     1,
			Source:            EventSource{NodeID: "node-1", ToolKey: "event-1"},
			Payload:           json.RawMessage(`{"confidence":0.9}`),
		},
		CreatedAt: time.Now().UTC(),
	}
}
