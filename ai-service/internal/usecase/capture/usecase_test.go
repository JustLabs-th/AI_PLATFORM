package capture

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	mediauc "ai-service/internal/usecase/media"
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

// ── fakes ────────────────────────────────────────────────────────────────────

// CreateDirect ทำงานต่อใน goroutine เบื้องหลัง เทสต์จึงอ่าน rows พร้อมกับที่
// goroutine นั้นเขียนผ่าน MarkFailed/MarkSucceeded* — fake ตัวนี้ต้องกันเอง
// (repository ตัวจริงเป็น DB ที่มี locking ของมันอยู่แล้ว)
type fakeCaptureRepo struct {
	mu   sync.Mutex
	rows map[string]*domain.CaptureRequest
}

func newFakeCaptureRepo() *fakeCaptureRepo {
	return &fakeCaptureRepo{rows: map[string]*domain.CaptureRequest{}}
}

func (r *fakeCaptureRepo) Create(_ context.Context, cr *domain.CaptureRequest) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	cr.ID = uuid.NewString()
	cr.CreatedAt = time.Now()
	cr.UpdatedAt = cr.CreatedAt
	copy := *cr
	r.rows[cr.ID] = &copy
	return nil
}

func (r *fakeCaptureRepo) GetByID(_ context.Context, id string) (*domain.CaptureRequest, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	cr, ok := r.rows[id]
	if !ok {
		return nil, nil
	}
	copy := *cr
	return &copy, nil
}

func (r *fakeCaptureRepo) ClaimNextPending(_ context.Context, edgeID string, now time.Time) (*domain.CaptureRequest, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var oldest *domain.CaptureRequest
	for _, cr := range r.rows {
		if cr.EdgeID == nil || *cr.EdgeID != edgeID || cr.Status != domain.CaptureStatusPending {
			continue
		}
		if !cr.ExpiresAt.After(now) {
			continue
		}
		if oldest == nil || cr.CreatedAt.Before(oldest.CreatedAt) {
			oldest = cr
		}
	}
	if oldest == nil {
		return nil, nil
	}
	oldest.Status = domain.CaptureStatusInProgress
	copy := *oldest
	return &copy, nil
}

func (r *fakeCaptureRepo) MarkSucceededImage(_ context.Context, id, imageID string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	cr, ok := r.rows[id]
	if !ok {
		return errors.New("not found")
	}
	cr.Status = domain.CaptureStatusSucceeded
	cr.ResultImageID = &imageID
	return nil
}

func (r *fakeCaptureRepo) MarkSucceededSnapshot(_ context.Context, id, storageKey string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	cr, ok := r.rows[id]
	if !ok {
		return errors.New("not found")
	}
	cr.Status = domain.CaptureStatusSucceeded
	cr.ResultStorageKey = &storageKey
	return nil
}

func (r *fakeCaptureRepo) MarkFailed(_ context.Context, id, code, message string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	cr, ok := r.rows[id]
	if !ok {
		return errors.New("not found")
	}
	cr.Status = domain.CaptureStatusFailed
	cr.ErrorCode = &code
	cr.ErrorMessage = &message
	return nil
}

func (r *fakeCaptureRepo) MarkTimeoutIfExpired(_ context.Context, id string, now time.Time) (*domain.CaptureRequest, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	cr, ok := r.rows[id]
	if !ok {
		return nil, nil
	}
	if (cr.Status != domain.CaptureStatusPending && cr.Status != domain.CaptureStatusInProgress) || cr.ExpiresAt.After(now) {
		copy := *cr
		return &copy, nil
	}
	cr.Status = domain.CaptureStatusTimeout
	copy := *cr
	return &copy, nil
}

type fakeHub struct{}

func (fakeHub) Subscribe(string) chan struct{}    { return make(chan struct{}) }
func (fakeHub) Unsubscribe(string, chan struct{}) {}
func (fakeHub) Notify(string)                     {}

// fakeMediaRepo implements only what Create/SubmitDatasetCaptureResult
// exercise (GetDatasetByID, GetImageByID); anything else panics if called.
type fakeMediaRepo struct {
	datasets map[string]*domain.Dataset
	images   map[string]*domain.Image
}

func (r *fakeMediaRepo) GetDatasetByID(_ context.Context, id string) (*domain.Dataset, error) {
	return r.datasets[id], nil
}
func (r *fakeMediaRepo) GetImageByID(_ context.Context, id string) (*domain.Image, error) {
	return r.images[id], nil
}

func (r *fakeMediaRepo) CreateDataset(context.Context, *domain.Dataset) error { panic("not used") }
func (r *fakeMediaRepo) ListDatasets(context.Context, string) ([]domain.Dataset, error) {
	panic("not used")
}
func (r *fakeMediaRepo) DeleteDataset(context.Context, string) error      { panic("not used") }
func (r *fakeMediaRepo) CreateLabel(context.Context, *domain.Label) error { panic("not used") }
func (r *fakeMediaRepo) ListLabels(context.Context, string) ([]domain.Label, error) {
	panic("not used")
}
func (r *fakeMediaRepo) UpdateLabel(context.Context, *domain.Label) error { panic("not used") }
func (r *fakeMediaRepo) DeleteLabel(context.Context, string) error        { panic("not used") }
func (r *fakeMediaRepo) CreateImage(context.Context, *domain.Image) error { panic("not used") }
func (r *fakeMediaRepo) CreateImageFromEvent(context.Context, *domain.Image, *domain.ImageEventSource) (bool, error) {
	panic("not used")
}
func (r *fakeMediaRepo) ListImages(context.Context, string, int, int) ([]domain.ImageWithCount, int, error) {
	panic("not used")
}
func (r *fakeMediaRepo) DeleteImage(context.Context, string) error { panic("not used") }
func (r *fakeMediaRepo) CountImagesByDataset(context.Context, []string) (map[string]int, error) {
	panic("not used")
}
func (r *fakeMediaRepo) DatasetLabelStats(context.Context, string) (*domain.DatasetLabelStats, error) {
	panic("not used")
}
func (r *fakeMediaRepo) CreateAnnotation(context.Context, *domain.Annotation) error {
	panic("not used")
}
func (r *fakeMediaRepo) ListAnnotations(context.Context, string) ([]domain.Annotation, error) {
	panic("not used")
}
func (r *fakeMediaRepo) ListAnnotationsByJobID(context.Context, string) ([]domain.Annotation, error) {
	panic("not used")
}
func (r *fakeMediaRepo) UpdateAnnotation(context.Context, *domain.Annotation) error {
	panic("not used")
}
func (r *fakeMediaRepo) DeleteAnnotation(context.Context, string) error { panic("not used") }
func (r *fakeMediaRepo) DeleteAnnotationsByImage(context.Context, string) error {
	panic("not used")
}
func (r *fakeMediaRepo) ReplaceAnnotations(context.Context, string, []*domain.Annotation) error {
	panic("not used")
}
func (r *fakeMediaRepo) ExportDatasetImages(context.Context, string) ([]repository.ExportImage, error) {
	panic("not used")
}
func (r *fakeMediaRepo) ExportDatasetAnnotations(context.Context, string) ([]repository.ExportAnnotation, error) {
	panic("not used")
}

// ── helpers ──────────────────────────────────────────────────────────────────

func newTestUseCase(captureRepo *fakeCaptureRepo, mediaRepo *fakeMediaRepo, now time.Time) *UseCase {
	mediaUC := mediauc.New(mediaRepo, nil, "bucket")
	uc := New(captureRepo, mediaUC, nil, "bucket", fakeHub{}, 25*time.Second, 50*time.Millisecond, 8<<20)
	uc.now = func() time.Time { return now }
	return uc
}

var testCamera = &domain.Camera{ID: "camera-1", EdgeID: "edge-1", Enabled: true}

const testRtspURL = "rtsp://camera.local:554/stream"

// newDirectTestUseCase enables direct capture with an empty (default-deny)
// allowlist, so any spawned fulfillDirect goroutine fails fast at the
// network-policy check instead of hanging or touching a real network.
func newDirectTestUseCase(captureRepo *fakeCaptureRepo, mediaRepo *fakeMediaRepo, now time.Time) *UseCase {
	uc := newTestUseCase(captureRepo, mediaRepo, now)
	uc.EnableDirectCapture(nil, nil, time.Second, 2)
	return uc
}

// ── tests ────────────────────────────────────────────────────────────────────

func TestCreate_RejectsDatasetFromDifferentProject(t *testing.T) {
	now := time.Now()
	mediaRepo := &fakeMediaRepo{datasets: map[string]*domain.Dataset{
		"dataset-1": {ID: "dataset-1", ProjectID: "other-project"},
	}}
	uc := newTestUseCase(newFakeCaptureRepo(), mediaRepo, now)
	dsID := "dataset-1"

	_, err := uc.Create(context.Background(), testCamera, "project-1", "user-1", domain.CaptureKindDatasetCapture, &dsID)
	if !errors.Is(err, ErrDatasetMismatch) {
		t.Fatalf("expected ErrDatasetMismatch, got %v", err)
	}
}

func TestCreate_RejectsKindDatasetCombinations(t *testing.T) {
	now := time.Now()
	mediaRepo := &fakeMediaRepo{datasets: map[string]*domain.Dataset{}}
	dsID := "dataset-1"

	t.Run("snapshot with dataset_id", func(t *testing.T) {
		uc := newTestUseCase(newFakeCaptureRepo(), mediaRepo, now)
		_, err := uc.Create(context.Background(), testCamera, "project-1", "user-1", domain.CaptureKindSnapshot, &dsID)
		if !errors.Is(err, ErrInvalidKind) {
			t.Fatalf("expected ErrInvalidKind, got %v", err)
		}
	})

	t.Run("dataset_capture without dataset_id", func(t *testing.T) {
		uc := newTestUseCase(newFakeCaptureRepo(), mediaRepo, now)
		_, err := uc.Create(context.Background(), testCamera, "project-1", "user-1", domain.CaptureKindDatasetCapture, nil)
		if !errors.Is(err, ErrInvalidKind) {
			t.Fatalf("expected ErrInvalidKind, got %v", err)
		}
	})
}

func TestCreate_RejectsDisabledCamera(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeCaptureRepo(), &fakeMediaRepo{}, now)
	disabled := &domain.Camera{ID: "camera-2", EdgeID: "edge-1", Enabled: false}

	_, err := uc.Create(context.Background(), disabled, "project-1", "user-1", domain.CaptureKindSnapshot, nil)
	if !errors.Is(err, ErrCameraDisabled) {
		t.Fatalf("expected ErrCameraDisabled, got %v", err)
	}
}

func TestLongPollForEdge_ReturnsImmediatelyWhenPending(t *testing.T) {
	now := time.Now()
	repo := newFakeCaptureRepo()
	uc := newTestUseCase(repo, &fakeMediaRepo{}, now)

	_, err := uc.Create(context.Background(), testCamera, "project-1", "user-1", domain.CaptureKindSnapshot, nil)
	if err != nil {
		t.Fatal(err)
	}

	start := time.Now()
	cr, err := uc.LongPollForEdge(context.Background(), "edge-1")
	if err != nil {
		t.Fatal(err)
	}
	if cr == nil {
		t.Fatal("expected a claimed request")
	}
	if time.Since(start) > 20*time.Millisecond {
		t.Fatalf("expected immediate claim, took %v", time.Since(start))
	}
	if cr.Status != domain.CaptureStatusInProgress {
		t.Fatalf("expected in_progress, got %s", cr.Status)
	}
}

func TestLongPollForEdge_TimesOutAndReturnsNilNil(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeCaptureRepo(), &fakeMediaRepo{}, now)

	start := time.Now()
	cr, err := uc.LongPollForEdge(context.Background(), "edge-with-nothing-pending")
	if err != nil {
		t.Fatal(err)
	}
	if cr != nil {
		t.Fatalf("expected nil, got %+v", cr)
	}
	if elapsed := time.Since(start); elapsed < 40*time.Millisecond {
		t.Fatalf("expected to wait out longPollWait (~50ms), only waited %v", elapsed)
	}
}

func TestSubmitDatasetCaptureResult_RejectsWrongEdge(t *testing.T) {
	now := time.Now()
	repo := newFakeCaptureRepo()
	mediaRepo := &fakeMediaRepo{
		datasets: map[string]*domain.Dataset{"dataset-1": {ID: "dataset-1", ProjectID: "project-1"}},
		images:   map[string]*domain.Image{"image-1": {ID: "image-1", DatasetID: "dataset-1"}},
	}
	uc := newTestUseCase(repo, mediaRepo, now)
	dsID := "dataset-1"
	cr, err := uc.Create(context.Background(), testCamera, "project-1", "user-1", domain.CaptureKindDatasetCapture, &dsID)
	if err != nil {
		t.Fatal(err)
	}

	err = uc.SubmitDatasetCaptureResult(context.Background(), cr.ID, "some-other-edge", "image-1")
	if !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden, got %v", err)
	}
}

func TestSubmitDatasetCaptureResult_RejectsImageOutsideDataset(t *testing.T) {
	now := time.Now()
	repo := newFakeCaptureRepo()
	mediaRepo := &fakeMediaRepo{
		datasets: map[string]*domain.Dataset{"dataset-1": {ID: "dataset-1", ProjectID: "project-1"}},
		images:   map[string]*domain.Image{"image-1": {ID: "image-1", DatasetID: "some-other-dataset"}},
	}
	uc := newTestUseCase(repo, mediaRepo, now)
	dsID := "dataset-1"
	cr, err := uc.Create(context.Background(), testCamera, "project-1", "user-1", domain.CaptureKindDatasetCapture, &dsID)
	if err != nil {
		t.Fatal(err)
	}

	err = uc.SubmitDatasetCaptureResult(context.Background(), cr.ID, "edge-1", "image-1")
	if !errors.Is(err, ErrDatasetMismatch) {
		t.Fatalf("expected ErrDatasetMismatch, got %v", err)
	}
}

func TestSubmitDatasetCaptureResult_Succeeds(t *testing.T) {
	now := time.Now()
	repo := newFakeCaptureRepo()
	mediaRepo := &fakeMediaRepo{
		datasets: map[string]*domain.Dataset{"dataset-1": {ID: "dataset-1", ProjectID: "project-1"}},
		images:   map[string]*domain.Image{"image-1": {ID: "image-1", DatasetID: "dataset-1"}},
	}
	uc := newTestUseCase(repo, mediaRepo, now)
	dsID := "dataset-1"
	cr, err := uc.Create(context.Background(), testCamera, "project-1", "user-1", domain.CaptureKindDatasetCapture, &dsID)
	if err != nil {
		t.Fatal(err)
	}

	if err := uc.SubmitDatasetCaptureResult(context.Background(), cr.ID, "edge-1", "image-1"); err != nil {
		t.Fatal(err)
	}
	got, err := uc.GetForBrowser(context.Background(), cr.ID, "project-1")
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != domain.CaptureStatusSucceeded || got.ResultImageID == nil || *got.ResultImageID != "image-1" {
		t.Fatalf("unexpected result: %+v", got)
	}
}

func TestGetForBrowser_LazilyMarksTimeout(t *testing.T) {
	repo := newFakeCaptureRepo()
	created := time.Now()
	uc := newTestUseCase(repo, &fakeMediaRepo{}, created)

	cr, err := uc.Create(context.Background(), testCamera, "project-1", "user-1", domain.CaptureKindSnapshot, nil)
	if err != nil {
		t.Fatal(err)
	}

	// Advance now() past expiry without ever claiming the request.
	uc.now = func() time.Time { return created.Add(uc.captureTimeout + time.Second) }

	got, err := uc.GetForBrowser(context.Background(), cr.ID, "project-1")
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != domain.CaptureStatusTimeout {
		t.Fatalf("expected timeout, got %s", got.Status)
	}
}

func TestGetForBrowser_RejectsWrongProject(t *testing.T) {
	now := time.Now()
	repo := newFakeCaptureRepo()
	uc := newTestUseCase(repo, &fakeMediaRepo{}, now)

	cr, err := uc.Create(context.Background(), testCamera, "project-1", "user-1", domain.CaptureKindSnapshot, nil)
	if err != nil {
		t.Fatal(err)
	}

	_, err = uc.GetForBrowser(context.Background(), cr.ID, "some-other-project")
	if !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden, got %v", err)
	}
}

// TestGetForBrowser_RejectsMalformedID guards against a regression seen in
// production: the frontend requesting .../capture-requests/undefined (a
// literal "undefined" string, not a UUID) must come back as a clean 404
// (ErrNotFound), not a raw DB driver error surfaced as a 500.
func TestGetForBrowser_RejectsMalformedID(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeCaptureRepo(), &fakeMediaRepo{}, now)

	for _, id := range []string{"undefined", "null", "", "not-a-uuid"} {
		t.Run(id, func(t *testing.T) {
			_, err := uc.GetForBrowser(context.Background(), id, "project-1")
			if !errors.Is(err, ErrNotFound) {
				t.Fatalf("expected ErrNotFound for id=%q, got %v", id, err)
			}
		})
	}
}

func TestCreateDirect_ReturnsErrDirectDisabledWhenNotEnabled(t *testing.T) {
	now := time.Now()
	uc := newTestUseCase(newFakeCaptureRepo(), &fakeMediaRepo{}, now)

	_, err := uc.CreateDirect(context.Background(), testRtspURL, "project-1", "user-1", domain.CaptureKindSnapshot, nil)
	if !errors.Is(err, ErrDirectDisabled) {
		t.Fatalf("expected ErrDirectDisabled, got %v", err)
	}
}

func TestCreateDirect_RejectsInvalidURL(t *testing.T) {
	now := time.Now()

	cases := []string{"", "http://camera.local/stream", "not-a-url"}
	for _, u := range cases {
		t.Run(u, func(t *testing.T) {
			uc := newDirectTestUseCase(newFakeCaptureRepo(), &fakeMediaRepo{}, now)
			_, err := uc.CreateDirect(context.Background(), u, "project-1", "user-1", domain.CaptureKindSnapshot, nil)
			if !errors.Is(err, ErrInvalidRtspURL) {
				t.Fatalf("expected ErrInvalidRtspURL, got %v", err)
			}
		})
	}
}

func TestCreateDirect_RejectsKindDatasetCombinations(t *testing.T) {
	now := time.Now()
	dsID := "dataset-1"

	t.Run("snapshot with dataset_id", func(t *testing.T) {
		uc := newDirectTestUseCase(newFakeCaptureRepo(), &fakeMediaRepo{}, now)
		_, err := uc.CreateDirect(context.Background(), testRtspURL, "project-1", "user-1", domain.CaptureKindSnapshot, &dsID)
		if !errors.Is(err, ErrInvalidKind) {
			t.Fatalf("expected ErrInvalidKind, got %v", err)
		}
	})

	t.Run("dataset_capture without dataset_id", func(t *testing.T) {
		uc := newDirectTestUseCase(newFakeCaptureRepo(), &fakeMediaRepo{}, now)
		_, err := uc.CreateDirect(context.Background(), testRtspURL, "project-1", "user-1", domain.CaptureKindDatasetCapture, nil)
		if !errors.Is(err, ErrInvalidKind) {
			t.Fatalf("expected ErrInvalidKind, got %v", err)
		}
	})
}

func TestCreateDirect_RejectsDatasetFromDifferentProject(t *testing.T) {
	now := time.Now()
	mediaRepo := &fakeMediaRepo{datasets: map[string]*domain.Dataset{
		"dataset-1": {ID: "dataset-1", ProjectID: "other-project"},
	}}
	uc := newDirectTestUseCase(newFakeCaptureRepo(), mediaRepo, now)
	dsID := "dataset-1"

	_, err := uc.CreateDirect(context.Background(), testRtspURL, "project-1", "user-1", domain.CaptureKindDatasetCapture, &dsID)
	if !errors.Is(err, ErrDatasetMismatch) {
		t.Fatalf("expected ErrDatasetMismatch, got %v", err)
	}
}

// TestCreateDirect_FulfillsAsyncAndFailsClosed proves a successfully
// validated direct request completes in the background (no Edge/poll
// involved) and — since this test enables direct capture with an empty
// allowlist — ends up failed with network_not_allowed rather than hanging
// or touching a real network.
func TestCreateDirect_FulfillsAsyncAndFailsClosed(t *testing.T) {
	now := time.Now()
	repo := newFakeCaptureRepo()
	uc := newDirectTestUseCase(repo, &fakeMediaRepo{}, now)

	cr, err := uc.CreateDirect(context.Background(), testRtspURL, "project-1", "user-1", domain.CaptureKindSnapshot, nil)
	if err != nil {
		t.Fatal(err)
	}
	if cr.Status != domain.CaptureStatusPending {
		t.Fatalf("expected pending immediately after CreateDirect, got %s", cr.Status)
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		got, err := uc.repo.GetByID(context.Background(), cr.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.Status == domain.CaptureStatusFailed {
			if got.ErrorCode == nil || *got.ErrorCode != domain.CaptureErrNetworkNotAllowed {
				t.Fatalf("expected error_code=%s, got %+v", domain.CaptureErrNetworkNotAllowed, got.ErrorCode)
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("timed out waiting for background direct capture to fail closed")
}
