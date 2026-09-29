package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	eventSpoolSuffix      = ".event.json"
	eventDispatchInterval = 2 * time.Second
	maxEventRetryBackoff  = 5 * time.Minute
	// eventQuotaSidecar mirrors python_tools/tools.py: tools.event.emit keeps
	// an incremental spool-usage count here and only rescans it periodically.
	eventQuotaSidecar = ".event-quota.json"
)

type EventSpoolRecord struct {
	Envelope      EventEnvelope `json:"envelope"`
	Attempts      int           `json:"attempts"`
	NextAttemptAt *time.Time    `json:"next_attempt_at,omitempty"`
	CreatedAt     time.Time     `json:"created_at"`
}

type eventSender interface {
	SetBase(serverURL string)
	IngestEvent(cfg *Config, envelope EventEnvelope) (*EventIngestResult, error)
}

// RunEventDispatcher continuously drains Python-produced Event spool records.
// Payload content is never written to logs or copied to a dead-letter file.
func RunEventDispatcher(client *Client) {
	ticker := time.NewTicker(eventDispatchInterval)
	defer ticker.Stop()
	for {
		cfg := gConfig.Load()
		if cfg != nil && cfg.APIToken != "" {
			if err := dispatchEventBatch(client, cfg, 50, time.Now().UTC()); err != nil {
				log.Printf("[events] dispatch: %v", err)
			}
		}
		<-ticker.C
	}
}

func dispatchEventBatch(client eventSender, cfg *Config, limit int, now time.Time) error {
	client.SetBase(cfg.ServerURL)
	var lastAck *time.Time
	var lastDeliveryError string
	status := EventDeliveryStatus{}
	defer func() {
		status.LastAckAt = lastAck
		if lastDeliveryError != "" {
			status.LastError = lastDeliveryError
		}
		gState.SetEventDelivery(status)
	}()
	entries, err := os.ReadDir(cfg.EventSpoolDir)
	if err != nil {
		status.LastError = "event spool is unavailable"
		return err
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	processed := 0
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), eventSpoolSuffix) {
			continue
		}
		path := filepath.Join(cfg.EventSpoolDir, entry.Name())
		record, err := readEventSpoolRecord(path)
		if err != nil {
			log.Printf("[events] discard malformed spool record %s", entry.Name())
			_ = os.Remove(path)
			continue
		}
		// Copy for the Edge display before any delivery decision, so events
		// waiting out a network outage still show locally. Idempotent.
		gLocalEvents.Record(record.Envelope)
		if record.NextAttemptAt != nil && record.NextAttemptAt.After(now) || processed >= limit {
			addEventSpoolStatus(&status, record, entry)
			continue
		}
		processed++

		result, sendErr := client.IngestEvent(cfg, record.Envelope)
		if sendErr == nil && result != nil && result.Accepted {
			ackTime := now
			lastAck = &ackTime
			if removeErr := os.Remove(path); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
				return removeErr
			}
			continue
		}
		if permanentEventError(sendErr) {
			lastDeliveryError = "server permanently rejected an Event contract"
			log.Printf("[events] rejected event_id=%s after permanent server response", record.Envelope.EventID)
			_ = os.Remove(path)
			continue
		}

		record.Attempts++
		lastDeliveryError = "Event delivery is waiting for retry"
		next := now.Add(eventRetryBackoff(record.Attempts))
		record.NextAttemptAt = &next
		if err := writeEventSpoolRecord(path, record); err != nil {
			return err
		}
		addEventSpoolStatus(&status, record, entry)
	}
	return nil
}

func addEventSpoolStatus(status *EventDeliveryStatus, record EventSpoolRecord, entry os.DirEntry) {
	status.SpoolDepth++
	if info, err := entry.Info(); err == nil {
		status.SpoolBytes += info.Size()
	}
	if record.Attempts > 0 {
		status.Retrying++
	}
	occurred := record.Envelope.OccurredAt
	if status.OldestOccurredAt == nil || occurred.Before(*status.OldestOccurredAt) {
		copy := occurred
		status.OldestOccurredAt = &copy
	}
}

func readEventSpoolRecord(path string) (EventSpoolRecord, error) {
	var record EventSpoolRecord
	data, err := os.ReadFile(path)
	if err != nil {
		return record, err
	}
	if err := json.Unmarshal(data, &record); err != nil {
		return record, err
	}
	if record.Envelope.EventID == "" {
		return record, errors.New("missing event_id")
	}
	return record, nil
}

func writeEventSpoolRecord(path string, record EventSpoolRecord) error {
	data, err := json.Marshal(record)
	if err != nil {
		return err
	}
	temp := path + ".tmp"
	if err := os.WriteFile(temp, data, 0600); err != nil {
		return err
	}
	if err := os.Rename(temp, path); err != nil {
		_ = os.Remove(temp)
		return fmt.Errorf("replace spool record: %w", err)
	}
	return nil
}

func eventRetryBackoff(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	backoff := time.Second * time.Duration(1<<min(attempt-1, 8))
	if backoff > maxEventRetryBackoff {
		return maxEventRetryBackoff
	}
	return backoff
}

func permanentEventError(err error) bool {
	var httpErr *HTTPError
	if !errors.As(err, &httpErr) {
		return false
	}
	// Only a syntactically invalid envelope is safe to discard immediately.
	// Authentication, authorization, conflict and contract errors can be
	// transient during token rotation or deployment propagation.
	return httpErr.StatusCode == http.StatusBadRequest
}
