// Package eventimport copies Workflow Event evidence (snapshots) into a project dataset, so
// frames the Edge captured in production can be labeled and used to fine-tune a model.
//
// The image is copied inside object storage (the Event's retention purge deletes the evidence,
// the dataset copy must outlive it) and a provenance row records which Event it came from.
// Importing the same Event into the same dataset twice is a no-op.
package eventimport

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"

	"ai-service/internal/domain"
	"ai-service/internal/repository"

	"github.com/google/uuid"
)

// MaxEventsPerImport bounds one request; the handler turns ErrTooMany into 422.
const MaxEventsPerImport = 100

const evidenceKindSnapshot = "snapshot"

var (
	ErrDatasetNotFound = errors.New("dataset not found")
	ErrNoEvents        = errors.New("at least one event id is required")
	ErrTooMany         = errors.New("too many events in one import")
)

// Skip reasons reported per event. They never reveal whether an Event exists in another project.
const (
	ReasonInvalidID     = "invalid_event_id"
	ReasonNotFound      = "event_not_found"
	ReasonNoSnapshot    = "no_snapshot"
	ReasonCopyFailed    = "copy_failed"
	ReasonSaveFailed    = "save_failed"
	ReasonLookupFailed  = "lookup_failed"
	defaultContentType  = "image/jpeg"
	snapshotFilenameFmt = "event-%s-snapshot.jpg"
)

// Storage is the object-storage subset the import needs (satisfied by *storage.S3).
type Storage interface {
	Copy(ctx context.Context, srcBucket, srcKey, dstBucket, dstKey string) error
	Delete(ctx context.Context, key string) error
}

type UseCase struct {
	events  repository.EventRepository
	media   repository.MediaRepository
	storage Storage
	bucket  string
}

func New(events repository.EventRepository, media repository.MediaRepository, storage Storage, bucket string) *UseCase {
	return &UseCase{events: events, media: media, storage: storage, bucket: bucket}
}

type Params struct {
	ProjectID string
	DatasetID string
	EventIDs  []string
	CreatedBy string
}

type EventImage struct {
	EventID string `json:"event_id"`
	ImageID string `json:"image_id"`
}

type SkippedEvent struct {
	EventID string `json:"event_id"`
	Reason  string `json:"reason"`
}

type ImportResult struct {
	// Imported are new dataset images; Existing were imported by an earlier request.
// The type names are unique on purpose: huma registers response schemas by Go type name, and a
// generic name such as Item or Result collides with another handler and panics at startup.
	Imported []EventImage `json:"imported"`
	Existing []EventImage `json:"existing"`
	Skipped  []SkippedEvent `json:"skipped"`
}

func (uc *UseCase) Import(ctx context.Context, p Params) (*ImportResult, error) {
	ids := dedupe(p.EventIDs)
	if len(ids) == 0 {
		return nil, ErrNoEvents
	}
	if len(ids) > MaxEventsPerImport {
		return nil, ErrTooMany
	}
	dataset, err := uc.media.GetDatasetByID(ctx, p.DatasetID)
	if err != nil {
		return nil, fmt.Errorf("load dataset: %w", err)
	}
	if dataset == nil || dataset.ProjectID != p.ProjectID {
		return nil, ErrDatasetNotFound
	}

	res := &ImportResult{Imported: []EventImage{}, Existing: []EventImage{}, Skipped: []SkippedEvent{}}
	for _, id := range ids {
		if _, err := uuid.Parse(id); err != nil {
			res.Skipped = append(res.Skipped, SkippedEvent{id, ReasonInvalidID})
			continue
		}
		item, existing, reason := uc.importOne(ctx, p, id)
		switch {
		case reason != "":
			res.Skipped = append(res.Skipped, SkippedEvent{id, reason})
		case existing:
			res.Existing = append(res.Existing, item)
		default:
			res.Imported = append(res.Imported, item)
		}
	}
	return res, nil
}

func (uc *UseCase) importOne(ctx context.Context, p Params, eventID string) (EventImage, bool, string) {
	event, err := uc.events.GetEvent(ctx, eventID)
	if err != nil {
		return EventImage{}, false, ReasonLookupFailed
	}
	// A different project's Event is reported exactly like a missing one.
	if event == nil || event.ProjectID != p.ProjectID {
		return EventImage{}, false, ReasonNotFound
	}
	evidence, err := uc.events.ListEventEvidence(ctx, eventID)
	if err != nil {
		return EventImage{}, false, ReasonLookupFailed
	}
	snapshot := pickSnapshot(evidence)
	if snapshot == nil {
		return EventImage{}, false, ReasonNoSnapshot
	}

	dstKey := "images/" + uuid.NewString()
	if err := uc.storage.Copy(ctx, uc.bucket, snapshot.StorageKey, uc.bucket, dstKey); err != nil {
		log.Printf("[eventimport] copy failed for event %s: %v", eventID, err)
		return EventImage{}, false, ReasonCopyFailed
	}

	contentType := snapshot.ContentType
	if contentType == "" {
		contentType = defaultContentType
	}
	size := snapshot.SizeBytes
	filename := fmt.Sprintf(snapshotFilenameFmt, shortID(eventID))
	img := &domain.Image{
		DatasetID:     p.DatasetID,
		StorageKey:    dstKey,
		StorageBucket: uc.bucket,
		Filename:      &filename,
		ContentType:   &contentType,
		SizeBytes:     &size,
	}
	src := &domain.ImageEventSource{
		DatasetID:    p.DatasetID,
		EventID:      eventID,
		EvidenceID:   snapshot.ID,
		EventType:    event.EventType,
		DeploymentID: event.DeploymentID,
		EdgeKey:      event.EdgeKey,
		CameraKey:    cameraKey(event.Payload),
		OccurredAt:   event.OccurredAt,
	}
	if p.CreatedBy != "" {
		src.CreatedBy = &p.CreatedBy
	}
	existing, err := uc.media.CreateImageFromEvent(ctx, img, src)
	if err != nil {
		_ = uc.storage.Delete(ctx, dstKey)
		log.Printf("[eventimport] save failed for event %s: %v", eventID, err)
		return EventImage{}, false, ReasonSaveFailed
	}
	if existing {
		// The earlier import already holds a copy; drop the one just made.
		_ = uc.storage.Delete(ctx, dstKey)
	}
	return EventImage{EventID: eventID, ImageID: img.ID}, existing, ""
}

func pickSnapshot(items []domain.EventEvidence) *domain.EventEvidence {
	for i := range items {
		if items[i].Kind == evidenceKindSnapshot && items[i].Status == "ready" && items[i].StorageKey != "" {
			return &items[i]
		}
	}
	return nil
}

// cameraKey reads payload.camera_key when the Event retained a payload; empty otherwise.
func cameraKey(payload domain.NullableJSON) string {
	if len(payload) == 0 {
		return ""
	}
	var body struct {
		CameraKey string `json:"camera_key"`
	}
	if json.Unmarshal(payload, &body) != nil {
		return ""
	}
	return body.CameraKey
}

func dedupe(ids []string) []string {
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

func shortID(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}
