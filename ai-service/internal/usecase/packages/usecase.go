package packages

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"context"
	"errors"
	"strconv"
	"strings"
)

var ErrNotFound = errors.New("package not found")

type UseCase struct {
	repo repository.PackageRepository
}

func New(repo repository.PackageRepository) *UseCase {
	return &UseCase{repo: repo}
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
