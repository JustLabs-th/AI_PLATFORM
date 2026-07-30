package packages

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"ai-service/pkg/storage"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"strconv"
	"strings"
)

var ErrNotFound = errors.New("package not found")
var ErrPackageNotAllowed = errors.New("package is not on the allowlist")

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
