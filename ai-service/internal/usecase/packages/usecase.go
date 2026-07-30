package packages

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"ai-service/pkg/storage"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

var ErrNotFound = errors.New("package not found")
var ErrPackageNotAllowed = errors.New("package is not on the allowlist")
var ErrPyPIPackageNotFound = errors.New("package/version not found on PyPI")
var ErrNoWheelAvailable = errors.New("no prebuilt wheel file available for this package/version")

// pypiBaseURL is a package-level var so tests can point it at a local
// httptest.Server instead of the real network.
var pypiBaseURL = "https://pypi.org"

// pypiTrustedFileHost is the only host FetchPackageFromPyPI will ever issue
// a second (file download) request to, regardless of what a JSON response
// claims a file's URL is — the package name itself is already admin-curated
// (must pre-exist and be allowed in the registry), but the actual bytes
// this backend fetches and serves to Edges should never be sourced from
// wherever an external API response happens to point.
const pypiTrustedFileHost = "files.pythonhosted.org"

type UseCase struct {
	repo    repository.PackageRepository
	storage *storage.S3
	bucket  string
}

func New(repo repository.PackageRepository, s3 *storage.S3, bucket string) *UseCase {
	return &UseCase{repo: repo, storage: s3, bucket: bucket}
}

// AllowlistMap returns a normalized map suitable for ResolveRuntime.
func (uc *UseCase) AllowlistMap(ctx context.Context) (map[string]bool, error) {
	return uc.repo.AllowlistMap(ctx)
}

func (uc *UseCase) ListPackages(ctx context.Context) ([]domain.PythonPackage, error) {
	return uc.repo.ListPackages(ctx)
}

func (uc *UseCase) GetPackage(ctx context.Context, name string) (*domain.PythonPackage, error) {
	pkg, err := uc.repo.GetPackage(ctx, name)
	if err != nil {
		return nil, err
	}
	if pkg == nil {
		return nil, ErrNotFound
	}
	return pkg, nil
}

func (uc *UseCase) UpsertPackage(ctx context.Context, pkg *domain.PythonPackage) error {
	if pkg.DisplayName == "" {
		pkg.DisplayName = pkg.Name
	}
	return uc.repo.UpsertPackage(ctx, pkg)
}

func (uc *UseCase) DeletePackage(ctx context.Context, name string) error {
	pkg, err := uc.repo.GetPackage(ctx, name)
	if err != nil {
		return err
	}
	if pkg == nil {
		return ErrNotFound
	}
	return uc.repo.DeletePackage(ctx, name)
}

func (uc *UseCase) GetSettings(ctx context.Context) (*domain.PackageSettings, error) {
	m, err := uc.repo.GetSettings(ctx)
	if err != nil {
		return nil, err
	}
	s := &domain.PackageSettings{
		MaxPackagesPerWorkflow: 20,
		AllowUnlisted:          false,
	}
	if v, ok := m["max_packages_per_workflow"]; ok {
		if n, err := strconv.Atoi(v); err == nil {
			s.MaxPackagesPerWorkflow = n
		}
	}
	if v, ok := m["allow_unlisted"]; ok {
		s.AllowUnlisted = strings.ToLower(v) == "true"
	}
	return s, nil
}

func (uc *UseCase) UpdateSettings(ctx context.Context, s *domain.PackageSettings, updatedBy string) error {
	if err := uc.repo.UpsertSetting(ctx,
		"max_packages_per_workflow",
		strconv.Itoa(s.MaxPackagesPerWorkflow),
		updatedBy); err != nil {
		return err
	}
	allowUnlisted := "false"
	if s.AllowUnlisted {
		allowUnlisted = "true"
	}
	return uc.repo.UpsertSetting(ctx, "allow_unlisted", allowUnlisted, updatedBy)
}

// ── Internal package index (admin-uploaded wheel files) ─────────────────────

func (uc *UseCase) ListPackageFiles(ctx context.Context, packageName string) ([]domain.PythonPackageFile, error) {
	return uc.repo.ListPackageFiles(ctx, packageName)
}

// ListPackagesWithFiles is what the public simple-index root page enumerates.
func (uc *UseCase) ListPackagesWithFiles(ctx context.Context) ([]string, error) {
	return uc.repo.ListPackagesWithFiles(ctx)
}

// UploadPackageFile stores an admin-uploaded wheel under
// packages/{normalized package name}/{filename} and records it. The package
// must already exist in the registry and be allowed — this table only ever
// attaches installable artifacts to packages the platform already trusts,
// it is not a second allowlist.
func (uc *UseCase) UploadPackageFile(ctx context.Context, packageName, filename string, data []byte, uploadedBy string) (*domain.PythonPackageFile, error) {
	pkg, err := uc.repo.GetPackage(ctx, packageName)
	if err != nil {
		return nil, err
	}
	if pkg == nil {
		return nil, ErrNotFound
	}
	if !pkg.Allowed {
		return nil, ErrPackageNotAllowed
	}

	sum := sha256.Sum256(data)
	storageKey := fmt.Sprintf("packages/%s/%s", normPkgNameForStorage(pkg.Name), filename)
	if err := uc.storage.PutObject(ctx, uc.bucket, storageKey, data, "application/octet-stream"); err != nil {
		return nil, err
	}

	f := &domain.PythonPackageFile{
		PackageName: pkg.Name,
		Filename:    filename,
		StorageKey:  storageKey,
		SizeBytes:   int64(len(data)),
		SHA256:      hex.EncodeToString(sum[:]),
		UploadedBy:  uploadedBy,
	}
	if err := uc.repo.CreatePackageFile(ctx, f); err != nil {
		return nil, err
	}
	return f, nil
}

// pypiFileEntry mirrors the relevant fields of one entry in PyPI JSON API's
// "urls" array (https://warehouse.pypa.io/api-reference/json.html).
type pypiFileEntry struct {
	Filename    string `json:"filename"`
	URL         string `json:"url"`
	Size        int64  `json:"size"`
	PackageType string `json:"packagetype"`
	Digests     struct {
		SHA256 string `json:"sha256"`
	} `json:"digests"`
}

type pypiReleaseResponse struct {
	URLs []pypiFileEntry `json:"urls"`
}

// FetchPackageFromPyPI downloads every prebuilt wheel file PyPI has for
// packageName/version (empty version = latest) and stores each exactly the
// way a manual upload would. ai-service (unlike an Edge) has real public
// internet access, so this saves an admin from manually downloading a wheel
// to their own machine first. Same allowlist gate as UploadPackageFile.
func (uc *UseCase) FetchPackageFromPyPI(ctx context.Context, packageName, version, uploadedBy string) ([]*domain.PythonPackageFile, error) {
	pkg, err := uc.repo.GetPackage(ctx, packageName)
	if err != nil {
		return nil, err
	}
	if pkg == nil {
		return nil, ErrNotFound
	}
	if !pkg.Allowed {
		return nil, ErrPackageNotAllowed
	}

	pypiPath := fmt.Sprintf("/pypi/%s/json", url.PathEscape(pkg.Name))
	if version != "" {
		pypiPath = fmt.Sprintf("/pypi/%s/%s/json", url.PathEscape(pkg.Name), url.PathEscape(version))
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, pypiBaseURL+pypiPath, nil)
	if err != nil {
		return nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("contact PyPI: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, ErrPyPIPackageNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("PyPI returned status %d", resp.StatusCode)
	}
	var release pypiReleaseResponse
	if err := json.NewDecoder(resp.Body).Decode(&release); err != nil {
		return nil, fmt.Errorf("parse PyPI response: %w", err)
	}

	var wheels []pypiFileEntry
	for _, f := range release.URLs {
		if f.PackageType == "bdist_wheel" {
			wheels = append(wheels, f)
		}
	}
	if len(wheels) == 0 {
		return nil, ErrNoWheelAvailable
	}

	var stored []*domain.PythonPackageFile
	for _, wheel := range wheels {
		parsed, err := url.Parse(wheel.URL)
		if err != nil || parsed.Host != pypiTrustedFileHost {
			return stored, fmt.Errorf("refusing to fetch %s from untrusted host %q", wheel.Filename, parsed.Host)
		}

		fileReq, err := http.NewRequestWithContext(ctx, http.MethodGet, wheel.URL, nil)
		if err != nil {
			return stored, err
		}
		fileResp, err := http.DefaultClient.Do(fileReq)
		if err != nil {
			return stored, fmt.Errorf("download %s: %w", wheel.Filename, err)
		}
		if fileResp.StatusCode != http.StatusOK {
			fileResp.Body.Close()
			return stored, fmt.Errorf("download %s: status %d", wheel.Filename, fileResp.StatusCode)
		}

		storageKey := fmt.Sprintf("packages/%s/%s", normPkgNameForStorage(pkg.Name), wheel.Filename)
		uploadErr := uc.storage.Upload(ctx, storageKey, "application/octet-stream", wheel.Size, fileResp.Body)
		fileResp.Body.Close()
		if uploadErr != nil {
			return stored, fmt.Errorf("store %s: %w", wheel.Filename, uploadErr)
		}

		f := &domain.PythonPackageFile{
			PackageName: pkg.Name,
			Filename:    wheel.Filename,
			StorageKey:  storageKey,
			SizeBytes:   wheel.Size,
			SHA256:      wheel.Digests.SHA256,
			UploadedBy:  uploadedBy,
		}
		if err := uc.repo.CreatePackageFile(ctx, f); err != nil {
			return stored, err
		}
		stored = append(stored, f)
	}
	return stored, nil
}

// DeletePackageFile removes the DB row and best-effort deletes the backing
// object — a failed storage delete leaves a harmless orphaned object rather
// than blocking the (already-authoritative) DB removal.
func (uc *UseCase) DeletePackageFile(ctx context.Context, id string) error {
	f, err := uc.repo.GetPackageFile(ctx, id)
	if err != nil {
		return err
	}
	if f == nil {
		return ErrNotFound
	}
	if err := uc.repo.DeletePackageFile(ctx, id); err != nil {
		return err
	}
	if err := uc.storage.Delete(ctx, f.StorageKey); err != nil {
		log.Printf("[packages] best-effort delete of %s failed: %v", f.StorageKey, err)
	}
	return nil
}

// normPkgNameForStorage is PEP 503 canonicalisation for storage keys —
// deliberately duplicated from postgres_package.go's unexported normPkgName
// (different package) rather than exported, to keep that helper private to
// the repository layer.
func normPkgNameForStorage(name string) string {
	return strings.ToLower(strings.NewReplacer("-", "_", ".", "_").Replace(name))
}
