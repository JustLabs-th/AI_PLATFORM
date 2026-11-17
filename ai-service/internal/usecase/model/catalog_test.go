package model

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"testing"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
)

type catalogRepo struct {
	repository.ModelRepository
	versions []domain.ModelVersion
}

func (r *catalogRepo) ListModelVersions(_ context.Context, projectID string) ([]domain.ModelVersion, error) {
	var out []domain.ModelVersion
	for _, v := range r.versions {
		if v.ProjectID == projectID {
			out = append(out, v)
		}
	}
	return out, nil
}

func (r *catalogRepo) CreateModelVersion(_ context.Context, mv *domain.ModelVersion) error {
	r.versions = append(r.versions, *mv)
	return nil
}

type catalogStorage struct{ keys []string }

func (s *catalogStorage) Upload(_ context.Context, key, _ string, _ int64, r io.Reader) error {
	if _, err := io.Copy(io.Discard, r); err != nil {
		return err
	}
	s.keys = append(s.keys, key)
	return nil
}

func catalogDir(t *testing.T, files ...string) string {
	t.Helper()
	dir := t.TempDir()
	for _, name := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("weights"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func testEntries() []CatalogEntry {
	return []CatalogEntry{
		{Name: "Pose N", File: "n-pose.pt", TaskType: "pose", OutputMetadata: `{"keypoint_count":17}`},
		{Name: "Pose S", File: "s-pose.pt", TaskType: "pose", OutputMetadata: `{"keypoint_count":17}`},
	}
}

func TestSeedProjectAddsEveryEntryOnceAndIsIdempotent(t *testing.T) {
	repo := &catalogRepo{versions: []domain.ModelVersion{{ID: "own", ProjectID: "p1", VersionNum: 1, TaskType: "detect"}}}
	storage := &catalogStorage{}
	seeder := New(repo).NewCatalogSeeder(storage, "bucket", catalogDir(t, "n-pose.pt", "s-pose.pt"), testEntries())
	ctx := context.Background()

	for i := 0; i < 2; i++ { // the second run must change nothing
		if err := seeder.SeedProject(ctx, "p1"); err != nil {
			t.Fatal(err)
		}
	}
	if len(repo.versions) != 3 {
		t.Fatalf("expected the own version plus two catalog versions, got %d: %+v", len(repo.versions), repo.versions)
	}
	pose := repo.versions[1]
	if !pose.IsPretrained || pose.TaskType != "pose" || pose.VersionNum != 2 || repo.versions[2].VersionNum != 3 {
		t.Fatalf("catalog version is wrong: %+v / %+v", pose, repo.versions[2])
	}
	if *pose.StorageKey != "models/pretrained/catalog/n-pose.pt" || *pose.StorageBucket != "bucket" || string(pose.OutputMetadata) != `{"keypoint_count":17}` {
		t.Fatalf("storage or metadata not carried: %+v", pose)
	}
	if len(storage.keys) != 2 {
		t.Fatalf("each checkpoint uploads once per run, got %v", storage.keys)
	}
}

func TestSeedProjectSharesOneUploadAcrossProjects(t *testing.T) {
	repo := &catalogRepo{}
	storage := &catalogStorage{}
	seeder := New(repo).NewCatalogSeeder(storage, "bucket", catalogDir(t, "n-pose.pt", "s-pose.pt"), testEntries())
	seeder.SeedProjects(context.Background(), []string{"p1", "p2", "p3"})
	if len(repo.versions) != 6 {
		t.Fatalf("expected two versions in each of three projects, got %d", len(repo.versions))
	}
	if len(storage.keys) != 2 {
		t.Fatalf("the weights must be uploaded once, not once per project: %v", storage.keys)
	}
}

func TestSeedProjectSkipsAMissingCheckpointWithoutFailing(t *testing.T) {
	repo := &catalogRepo{}
	seeder := New(repo).NewCatalogSeeder(&catalogStorage{}, "bucket", catalogDir(t, "s-pose.pt"), testEntries())
	if err := seeder.SeedProject(context.Background(), "p1"); err != nil {
		t.Fatalf("a missing weights file must not fail seeding: %v", err)
	}
	if len(repo.versions) != 1 || *repo.versions[0].Name != "Pose S" {
		t.Fatalf("only the present checkpoint should be seeded, got %+v", repo.versions)
	}
}
