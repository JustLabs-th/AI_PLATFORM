package packages

import (
	"ai-service/internal/domain"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

// ── fakes ────────────────────────────────────────────────────────────────────

type fakePackageRepo struct {
	packages map[string]*domain.PythonPackage
	files    map[string]*domain.PythonPackageFile
}

func newFakePackageRepo() *fakePackageRepo {
	return &fakePackageRepo{
		packages: map[string]*domain.PythonPackage{},
		files:    map[string]*domain.PythonPackageFile{},
	}
}

func (r *fakePackageRepo) ListPackages(context.Context) ([]domain.PythonPackage, error) {
	return nil, nil
}
func (r *fakePackageRepo) GetPackage(_ context.Context, name string) (*domain.PythonPackage, error) {
	return r.packages[name], nil
}
func (r *fakePackageRepo) UpsertPackage(_ context.Context, pkg *domain.PythonPackage) error {
	r.packages[pkg.Name] = pkg
	return nil
}
func (r *fakePackageRepo) DeletePackage(_ context.Context, name string) error {
	delete(r.packages, name)
	return nil
}
func (r *fakePackageRepo) AllowlistMap(context.Context) (map[string]bool, error) { return nil, nil }
func (r *fakePackageRepo) GetSettings(context.Context) (map[string]string, error) {
	return nil, nil
}
func (r *fakePackageRepo) UpsertSetting(context.Context, string, string, string) error { return nil }

func (r *fakePackageRepo) ListPackageFiles(_ context.Context, packageName string) ([]domain.PythonPackageFile, error) {
	var out []domain.PythonPackageFile
	for _, f := range r.files {
		if f.PackageName == packageName {
			out = append(out, *f)
		}
	}
	return out, nil
}
func (r *fakePackageRepo) ListPackagesWithFiles(context.Context) ([]string, error) { return nil, nil }
func (r *fakePackageRepo) CreatePackageFile(_ context.Context, f *domain.PythonPackageFile) error {
	f.ID = "file-" + f.Filename
	r.files[f.ID] = f
	return nil
}
func (r *fakePackageRepo) GetPackageFile(_ context.Context, id string) (*domain.PythonPackageFile, error) {
	return r.files[id], nil
}
func (r *fakePackageRepo) DeletePackageFile(_ context.Context, id string) error {
	delete(r.files, id)
	return nil
}

// ── tests ────────────────────────────────────────────────────────────────────

// UploadPackageFile's two validation gates (package must exist, package must
// be allowed) run before any storage interaction, so they're testable without
// a real *storage.S3 — this codebase has no fake/mock for storage.S3
// (a concrete struct, not an interface) and doesn't unit-test that layer
// elsewhere either (mediauc/captureuc have no S3-touching usecase tests);
// the actual upload-succeeds-and-stores-a-row path is covered by this
// feature's manual local end-to-end proof instead, matching that convention.

func TestUploadPackageFile_RejectsUnknownPackage(t *testing.T) {
	repo := newFakePackageRepo()
	uc := New(repo, nil, "test-bucket")
	_, err := uc.UploadPackageFile(context.Background(), "does-not-exist", "pkg-1.0-py3-none-any.whl", []byte("data"), "admin")
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
}

func TestUploadPackageFile_RejectsNotAllowedPackage(t *testing.T) {
	repo := newFakePackageRepo()
	repo.packages["numpy"] = &domain.PythonPackage{Name: "numpy", Allowed: false}
	uc := New(repo, nil, "test-bucket")
	_, err := uc.UploadPackageFile(context.Background(), "numpy", "numpy-2.4.1-py3-none-any.whl", []byte("data"), "admin")
	if !errors.Is(err, ErrPackageNotAllowed) {
		t.Fatalf("expected ErrPackageNotAllowed, got %v", err)
	}
}

func TestDeletePackageFile_NotFoundReturnsErrNotFound(t *testing.T) {
	repo := newFakePackageRepo()
	uc := New(repo, nil, "test-bucket")
	if err := uc.DeletePackageFile(context.Background(), "missing-id"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
}

// ── FetchPackageFromPyPI ─────────────────────────────────────────────────────
//
// The allowlist gates and PyPI-response validation all run before ever
// touching *storage.S3 (nil in every test here, same constraint as
// UploadPackageFile's tests above) — the only path that would reach storage
// (a normal release with a matching wheel) is covered by this feature's
// manual local end-to-end proof instead.

func withPyPIServer(t *testing.T, body string, status int) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	original := pypiBaseURL
	pypiBaseURL = srv.URL
	t.Cleanup(func() { pypiBaseURL = original })
}

func TestFetchPackageFromPyPI_RejectsUnknownPackage(t *testing.T) {
	repo := newFakePackageRepo()
	uc := New(repo, nil, "test-bucket")
	_, err := uc.FetchPackageFromPyPI(context.Background(), "does-not-exist", "", "admin")
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
}

func TestFetchPackageFromPyPI_RejectsNotAllowedPackage(t *testing.T) {
	repo := newFakePackageRepo()
	repo.packages["numpy"] = &domain.PythonPackage{Name: "numpy", Allowed: false}
	uc := New(repo, nil, "test-bucket")
	_, err := uc.FetchPackageFromPyPI(context.Background(), "numpy", "", "admin")
	if !errors.Is(err, ErrPackageNotAllowed) {
		t.Fatalf("expected ErrPackageNotAllowed, got %v", err)
	}
}

func TestFetchPackageFromPyPI_PyPI404ReturnsErrPyPIPackageNotFound(t *testing.T) {
	repo := newFakePackageRepo()
	repo.packages["ghostpkg"] = &domain.PythonPackage{Name: "ghostpkg", Allowed: true}
	withPyPIServer(t, `{"message":"Not Found"}`, http.StatusNotFound)
	uc := New(repo, nil, "test-bucket")
	_, err := uc.FetchPackageFromPyPI(context.Background(), "ghostpkg", "", "admin")
	if !errors.Is(err, ErrPyPIPackageNotFound) {
		t.Fatalf("expected ErrPyPIPackageNotFound, got %v", err)
	}
}

func TestFetchPackageFromPyPI_SdistOnlyReturnsErrNoWheelAvailable(t *testing.T) {
	repo := newFakePackageRepo()
	repo.packages["somepkg"] = &domain.PythonPackage{Name: "somepkg", Allowed: true}
	withPyPIServer(t, `{"urls":[{"filename":"somepkg-1.0.tar.gz","url":"https://files.pythonhosted.org/somepkg-1.0.tar.gz","size":100,"packagetype":"sdist","digests":{"sha256":"abc"}}]}`, http.StatusOK)
	uc := New(repo, nil, "test-bucket")
	_, err := uc.FetchPackageFromPyPI(context.Background(), "somepkg", "", "admin")
	if !errors.Is(err, ErrNoWheelAvailable) {
		t.Fatalf("expected ErrNoWheelAvailable, got %v", err)
	}
}

func TestFetchPackageFromPyPI_RejectsUntrustedFileHost(t *testing.T) {
	repo := newFakePackageRepo()
	repo.packages["somepkg"] = &domain.PythonPackage{Name: "somepkg", Allowed: true}
	withPyPIServer(t, `{"urls":[{"filename":"somepkg-1.0-py3-none-any.whl","url":"https://evil.example.com/somepkg-1.0-py3-none-any.whl","size":100,"packagetype":"bdist_wheel","digests":{"sha256":"abc"}}]}`, http.StatusOK)
	uc := New(repo, nil, "test-bucket")
	_, err := uc.FetchPackageFromPyPI(context.Background(), "somepkg", "", "admin")
	if err == nil {
		t.Fatal("expected an error rejecting the untrusted file host, got nil")
	}
}
