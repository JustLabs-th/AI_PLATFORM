package model

import (
	"context"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sync"

	"ai-service/internal/domain"
)

// CatalogEntry is an official pretrained checkpoint every project receives as a
// ready-to-use model version, with no training. The weights are not in the repo
// or the image: they live in a directory on the host (PRETRAINED_DIR) so the
// Ultralytics files can be replaced without rebuilding the service.
type CatalogEntry struct {
	Name           string
	File           string
	TaskType       string
	OutputMetadata string
}

// DefaultCatalog is what is seeded today. Only tasks the Edge runtime can run
// belong here (detect and pose); add segmentation, classification and the rest
// when the Edge gets their parsers.
//
// The Ultralytics YOLO26 weights are AGPL-3.0 (https://www.ultralytics.com/license).
var DefaultCatalog = []CatalogEntry{
	{
		Name:           "YOLO26n Pose (COCO)",
		File:           "yolo26n-pose.pt",
		TaskType:       "pose",
		OutputMetadata: `{"keypoint_count":17,"keypoint_format":"coco17","class_names":["person"]}`,
	},
	{
		Name:           "YOLO26s Pose (COCO)",
		File:           "yolo26s-pose.pt",
		TaskType:       "pose",
		OutputMetadata: `{"keypoint_count":17,"keypoint_format":"coco17","class_names":["person"]}`,
	},
}

// CatalogStorage is the slice of object storage the seeder needs.
type CatalogStorage interface {
	Upload(ctx context.Context, key, contentType string, size int64, r io.Reader) error
}

// CatalogSeeder gives every project the catalog's model versions, once.
type CatalogSeeder struct {
	uc      *UseCase
	storage CatalogStorage
	bucket  string
	dir     string
	entries []CatalogEntry

	mu       sync.Mutex      // serializes seeding so version numbers do not collide
	uploaded map[string]bool // catalog files already in object storage this run
}

// NewCatalogSeeder seeds entries from dir. A missing file is skipped, never fatal.
func (uc *UseCase) NewCatalogSeeder(storage CatalogStorage, bucket, dir string, entries []CatalogEntry) *CatalogSeeder {
	return &CatalogSeeder{uc: uc, storage: storage, bucket: bucket, dir: dir, entries: entries, uploaded: map[string]bool{}}
}

func (s *CatalogSeeder) storageKey(entry CatalogEntry) string {
	// One shared object per checkpoint: every project's version points at it.
	return "models/pretrained/catalog/" + entry.File
}

func (s *CatalogSeeder) ensureUploaded(ctx context.Context, entry CatalogEntry) error {
	if s.uploaded[entry.File] {
		return nil
	}
	file, err := os.Open(filepath.Join(s.dir, entry.File))
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if info.Size() == 0 {
		return fmt.Errorf("%s is empty", entry.File)
	}
	if err := s.storage.Upload(ctx, s.storageKey(entry), "application/octet-stream", info.Size(), file); err != nil {
		return err
	}
	s.uploaded[entry.File] = true
	return nil
}

// SeedProject adds every catalog entry the project does not have yet. It is
// idempotent: an entry is recognised by its name among the project's pretrained
// versions, so a restart or a repeated call never duplicates one.
func (s *CatalogSeeder) SeedProject(ctx context.Context, projectID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	existing, err := s.uc.repo.ListModelVersions(ctx, projectID)
	if err != nil {
		return err
	}
	have := map[string]bool{}
	for _, version := range existing {
		if version.IsPretrained && version.Name != nil {
			have[*version.Name] = true
		}
	}
	next := len(existing) + 1
	for _, entry := range s.entries {
		if have[entry.Name] {
			continue
		}
		if err := s.ensureUploaded(ctx, entry); err != nil {
			if os.IsNotExist(err) {
				log.Printf("[pretrained] %s not found in %s; skipping", entry.File, s.dir)
				continue
			}
			return fmt.Errorf("upload %s: %w", entry.File, err)
		}
		name, key, bucket := entry.Name, s.storageKey(entry), s.bucket
		version := &domain.ModelVersion{
			ProjectID:      projectID,
			VersionNum:     next,
			Name:           &name,
			StorageKey:     &key,
			StorageBucket:  &bucket,
			IsPretrained:   true,
			TaskType:       entry.TaskType,
			OutputMetadata: domain.RawJSON(entry.OutputMetadata),
		}
		if err := s.uc.repo.CreateModelVersion(ctx, version); err != nil {
			return fmt.Errorf("create %s: %w", entry.Name, err)
		}
		next++
	}
	return nil
}

// SeedProjects seeds each project, logging and continuing past a failed one.
func (s *CatalogSeeder) SeedProjects(ctx context.Context, projectIDs []string) {
	for _, id := range projectIDs {
		if err := s.SeedProject(ctx, id); err != nil {
			log.Printf("[pretrained] seeding project %s failed: %v", id, err)
		}
	}
}
