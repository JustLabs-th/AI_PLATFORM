package eventimport

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
)

const (
	projectA = "11111111-1111-1111-1111-111111111111"
	projectB = "22222222-2222-2222-2222-222222222222"
	datasetA = "33333333-3333-3333-3333-333333333333"
	event1   = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1"
	event2   = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2"
	event3   = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3"
)

type fakeEvents struct {
	repository.EventRepository
	events   map[string]*domain.WorkflowEvent
	evidence map[string][]domain.EventEvidence
}

func (f *fakeEvents) GetEvent(_ context.Context, id string) (*domain.WorkflowEvent, error) {
	return f.events[id], nil
}
func (f *fakeEvents) ListEventEvidence(_ context.Context, id string) ([]domain.EventEvidence, error) {
	return f.evidence[id], nil
}

type fakeMedia struct {
	repository.MediaRepository
	dataset   *domain.Dataset
	existing  map[string]string // event id -> image id imported earlier
	saveErr   error
	saved     []*domain.ImageEventSource
	savedImgs []*domain.Image
}

func (f *fakeMedia) GetDatasetByID(_ context.Context, id string) (*domain.Dataset, error) {
	if f.dataset != nil && f.dataset.ID == id {
		return f.dataset, nil
	}
	return nil, nil
}

func (f *fakeMedia) CreateImageFromEvent(_ context.Context, img *domain.Image, src *domain.ImageEventSource) (bool, error) {
	if f.saveErr != nil {
		return false, f.saveErr
	}
	if id, ok := f.existing[src.EventID]; ok {
		img.ID = id
		return true, nil
	}
	img.ID = fmt.Sprintf("img-%d", len(f.saved)+1)
	f.saved = append(f.saved, src)
	f.savedImgs = append(f.savedImgs, img)
	return false, nil
}

type copyCall struct{ srcBucket, srcKey, dstBucket, dstKey string }

type fakeStorage struct {
	copies  []copyCall
	deleted []string
	copyErr error
}

func (f *fakeStorage) Copy(_ context.Context, sb, sk, db, dk string) error {
	if f.copyErr != nil {
		return f.copyErr
	}
	f.copies = append(f.copies, copyCall{sb, sk, db, dk})
	return nil
}

func (f *fakeStorage) Delete(_ context.Context, key string) error {
	f.deleted = append(f.deleted, key)
	return nil
}

func snapshot(id, key string) domain.EventEvidence {
	return domain.EventEvidence{ID: id, Kind: "snapshot", Status: "ready", StorageKey: key, ContentType: "image/jpeg", SizeBytes: 1234}
}

func newFixture() (*UseCase, *fakeEvents, *fakeMedia, *fakeStorage) {
	ev := &fakeEvents{
		events: map[string]*domain.WorkflowEvent{
			event1: {EventID: event1, ProjectID: projectA, EventType: "safety.detection", DeploymentID: "dep-1", EdgeKey: "1268f6j",
				OccurredAt: time.Date(2026, 11, 24, 9, 0, 0, 0, time.UTC), Payload: domain.NullableJSON(`{"camera_key":"cam01-curing-unit3"}`)},
			event2: {EventID: event2, ProjectID: projectB, EventType: "safety.detection"},
			event3: {EventID: event3, ProjectID: projectA, EventType: "safety.detection"},
		},
		evidence: map[string][]domain.EventEvidence{
			event1: {snapshot("e1", "events/p/e1/snapshot.jpg")},
			event2: {snapshot("e2", "events/p/e2/snapshot.jpg")},
			event3: {{ID: "e3", Kind: "video", Status: "ready", StorageKey: "events/p/e3/video.mp4"}},
		},
	}
	media := &fakeMedia{dataset: &domain.Dataset{ID: datasetA, ProjectID: projectA}, existing: map[string]string{}}
	st := &fakeStorage{}
	return New(ev, media, st, "media-bucket"), ev, media, st
}

func TestImportCopiesSnapshotAndRecordsProvenance(t *testing.T) {
	uc, _, media, st := newFixture()
	res, err := uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: datasetA, EventIDs: []string{event1}, CreatedBy: "user-1"})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Imported) != 1 || res.Imported[0].EventID != event1 || res.Imported[0].ImageID != "img-1" {
		t.Fatalf("imported = %+v", res.Imported)
	}
	if len(st.copies) != 1 || st.copies[0].srcKey != "events/p/e1/snapshot.jpg" || st.copies[0].dstBucket != "media-bucket" {
		t.Fatalf("copies = %+v", st.copies)
	}
	if got := media.savedImgs[0]; got.StorageKey != st.copies[0].dstKey || got.DatasetID != datasetA || *got.SizeBytes != 1234 {
		t.Fatalf("image = %+v", got)
	}
	src := media.saved[0]
	if src.EventID != event1 || src.EvidenceID != "e1" || src.CameraKey != "cam01-curing-unit3" || src.EdgeKey != "1268f6j" ||
		src.DeploymentID != "dep-1" || src.CreatedBy == nil || *src.CreatedBy != "user-1" {
		t.Fatalf("provenance = %+v", src)
	}
}

func TestImportIsIdempotentAndDropsTheExtraCopy(t *testing.T) {
	uc, _, media, st := newFixture()
	media.existing[event1] = "img-earlier"
	res, err := uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: datasetA, EventIDs: []string{event1}})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Imported) != 0 || len(res.Existing) != 1 || res.Existing[0].ImageID != "img-earlier" {
		t.Fatalf("result = %+v", res)
	}
	if len(st.deleted) != 1 || st.deleted[0] != st.copies[0].dstKey {
		t.Fatalf("the duplicate copy must be deleted: copies=%+v deleted=%v", st.copies, st.deleted)
	}
}

func TestImportSkipsEventsThatCannotBeImported(t *testing.T) {
	uc, _, _, st := newFixture()
	const missing = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
	res, err := uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: datasetA,
		EventIDs: []string{event2, event3, "not-a-uuid", missing}})
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{event2: ReasonNotFound, event3: ReasonNoSnapshot, "not-a-uuid": ReasonInvalidID, missing: ReasonNotFound}
	if len(res.Imported) != 0 || len(res.Skipped) != len(want) {
		t.Fatalf("result = %+v", res)
	}
	for _, s := range res.Skipped {
		if want[s.EventID] != s.Reason {
			t.Errorf("event %s skipped as %q, want %q", s.EventID, s.Reason, want[s.EventID])
		}
	}
	if len(st.copies) != 0 {
		t.Fatalf("nothing may be copied for a skipped event, got %+v", st.copies)
	}
}

func TestImportRejectsAnotherProjectsDataset(t *testing.T) {
	uc, _, media, st := newFixture()
	media.dataset.ProjectID = projectB
	if _, err := uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: datasetA, EventIDs: []string{event1}}); !errors.Is(err, ErrDatasetNotFound) {
		t.Fatalf("err = %v, want ErrDatasetNotFound", err)
	}
	if _, err := uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: "missing", EventIDs: []string{event1}}); !errors.Is(err, ErrDatasetNotFound) {
		t.Fatalf("err = %v, want ErrDatasetNotFound for an unknown dataset", err)
	}
	if len(st.copies) != 0 {
		t.Fatal("no copy may happen when the dataset is rejected")
	}
}

func TestImportValidatesTheRequestSize(t *testing.T) {
	uc, _, _, _ := newFixture()
	if _, err := uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: datasetA, EventIDs: []string{"", ""}}); !errors.Is(err, ErrNoEvents) {
		t.Fatalf("err = %v, want ErrNoEvents", err)
	}
	many := make([]string, MaxEventsPerImport+1)
	for i := range many {
		many[i] = fmt.Sprintf("00000000-0000-0000-0000-%012d", i)
	}
	if _, err := uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: datasetA, EventIDs: many}); !errors.Is(err, ErrTooMany) {
		t.Fatalf("err = %v, want ErrTooMany", err)
	}
}

func TestImportDedupesRepeatedEventIDs(t *testing.T) {
	uc, _, _, st := newFixture()
	res, err := uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: datasetA, EventIDs: []string{event1, event1, event1}})
	if err != nil || len(res.Imported) != 1 || len(st.copies) != 1 {
		t.Fatalf("res=%+v err=%v copies=%d", res, err, len(st.copies))
	}
}

func TestImportReportsStorageAndDatabaseFailuresWithoutLeaking(t *testing.T) {
	uc, _, media, st := newFixture()
	st.copyErr = errors.New("minio down")
	res, _ := uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: datasetA, EventIDs: []string{event1}})
	if len(res.Skipped) != 1 || res.Skipped[0].Reason != ReasonCopyFailed || len(media.saved) != 0 {
		t.Fatalf("copy failure: %+v saved=%d", res, len(media.saved))
	}

	uc, _, media, st = newFixture()
	media.saveErr = errors.New("db down")
	res, _ = uc.Import(context.Background(), Params{ProjectID: projectA, DatasetID: datasetA, EventIDs: []string{event1}})
	if len(res.Skipped) != 1 || res.Skipped[0].Reason != ReasonSaveFailed {
		t.Fatalf("save failure: %+v", res)
	}
	if len(st.deleted) != 1 || st.deleted[0] != st.copies[0].dstKey {
		t.Fatalf("the copied object must be removed when the database insert fails: %v", st.deleted)
	}
}
