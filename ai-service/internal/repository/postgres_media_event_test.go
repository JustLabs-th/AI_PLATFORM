package repository

import (
	"context"
	"os"
	"testing"
	"time"

	"ai-service/internal/domain"

	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)

// Integration test: runs only when AI_TEST_DATABASE_DSN points at a database that has every migration
// applied (including 039_image_event_sources.sql), e.g.
//
//	AI_TEST_DATABASE_DSN="host=localhost port=55432 user=postgres password=test dbname=ai_db sslmode=disable"
//
// It creates its own project/dataset and removes them when done.
func TestCreateImageFromEventIsIdempotentAndCascades(t *testing.T) {
	dsn := os.Getenv("AI_TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("AI_TEST_DATABASE_DSN not set")
	}
	ctx := context.Background()
	db, err := sqlx.Connect("postgres", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var projectID, datasetID string
	if err := db.QueryRowContext(ctx,
		`INSERT INTO projects (project_key, name, created_by) VALUES ('evimport-it', 'evimport', gen_random_uuid()) RETURNING id`,
	).Scan(&projectID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM projects WHERE id = $1`, projectID) })
	if err := db.QueryRowContext(ctx,
		`INSERT INTO datasets (project_id, name) VALUES ($1, 'ds') RETURNING id`, projectID,
	).Scan(&datasetID); err != nil {
		t.Fatal(err)
	}

	repo := NewPostgresMediaRepo(db)
	const eventID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1"
	const evidenceID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1"
	newImage := func(key string) *domain.Image {
		name, ct, size := "event-aaaaaaaa-snapshot.jpg", "image/jpeg", int64(1234)
		return &domain.Image{DatasetID: datasetID, StorageKey: key, StorageBucket: "media-bucket", Filename: &name, ContentType: &ct, SizeBytes: &size}
	}
	source := func() *domain.ImageEventSource {
		return &domain.ImageEventSource{DatasetID: datasetID, EventID: eventID, EvidenceID: evidenceID, EventType: "safety.detection",
			DeploymentID: "dep-1", EdgeKey: "1268f6j", CameraKey: "cam01-curing-unit3", OccurredAt: time.Now().UTC()}
	}

	first := newImage("images/first")
	existing, err := repo.CreateImageFromEvent(ctx, first, source())
	if err != nil || existing || first.ID == "" {
		t.Fatalf("first import: existing=%v err=%v id=%q", existing, err, first.ID)
	}

	second := newImage("images/second")
	existing, err = repo.CreateImageFromEvent(ctx, second, source())
	if err != nil || !existing || second.ID != first.ID {
		t.Fatalf("second import must report the earlier image: existing=%v err=%v id=%q want %q", existing, err, second.ID, first.ID)
	}
	var images int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM images WHERE dataset_id = $1`, datasetID).Scan(&images); err != nil || images != 1 {
		t.Fatalf("images in dataset = %d (err %v), want exactly 1", images, err)
	}

	// The dataset image list scans `i.*` into a fixed struct; the provenance table must not disturb it.
	listed, total, err := repo.ListImages(ctx, datasetID, 10, 0)
	if err != nil || total != 1 || len(listed) != 1 || listed[0].StorageKey != "images/first" {
		t.Fatalf("ListImages: total=%d len=%d err=%v", total, len(listed), err)
	}

	var camera string
	if err := db.QueryRowContext(ctx, `SELECT camera_key FROM image_event_sources WHERE image_id = $1`, first.ID).Scan(&camera); err != nil || camera != "cam01-curing-unit3" {
		t.Fatalf("provenance camera_key = %q (err %v)", camera, err)
	}

	// A failed provenance insert must not leave a half-created image behind.
	bad := source()
	bad.EventID = "not-a-uuid"
	if _, err := repo.CreateImageFromEvent(ctx, newImage("images/bad"), bad); err == nil {
		t.Fatal("an invalid event id must fail")
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM images WHERE dataset_id = $1`, datasetID).Scan(&images); err != nil || images != 1 {
		t.Fatalf("failed import left %d images, want 1 (the transaction must roll back)", images)
	}

	// Deleting the image removes its provenance; the Event is not needed for that to work.
	if err := repo.DeleteImage(ctx, first.ID); err != nil {
		t.Fatal(err)
	}
	var sources int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM image_event_sources WHERE dataset_id = $1`, datasetID).Scan(&sources); err != nil || sources != 0 {
		t.Fatalf("provenance rows after image delete = %d (err %v), want 0", sources, err)
	}
}
