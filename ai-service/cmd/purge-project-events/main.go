package main

import (
	"context"
	"database/sql"
	"flag"
	"fmt"
	"os"
	"strings"

	_ "github.com/lib/pq"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
func requiredEnv(key string) string {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		panic(key + " is required")
	}
	return value
}
func endpoint(value string) string {
	return strings.TrimPrefix(strings.TrimPrefix(value, "http://"), "https://")
}

func main() {
	execute := flag.Bool("execute", false, "delete the verified project Events and evidence")
	projectKey := flag.String("project", "traffic-stop", "exact project key")
	flag.Parse()
	ctx := context.Background()
	dsn := fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=%s", env("AI_DB_HOST", "localhost"), env("AI_DB_PORT", "5432"), env("AI_DB_USER", "postgres"), requiredEnv("AI_DB_PASSWORD"), env("AI_DB_NAME", "ai_db"), env("AI_DB_SSLMODE", "disable"))
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		panic(err)
	}
	defer db.Close()
	var projectID string
	if err := db.QueryRowContext(ctx, `SELECT id FROM projects WHERE project_key=$1`, *projectKey).Scan(&projectID); err != nil {
		panic(err)
	}
	var events, evidence int64
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM workflow_events WHERE project_id=$1`, projectID).Scan(&events); err != nil {
		panic(err)
	}
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM event_evidence ee JOIN workflow_events we ON we.event_id=ee.event_id WHERE we.project_id=$1`, projectID).Scan(&evidence); err != nil {
		panic(err)
	}
	prefix := "events/" + projectID + "/"
	client, err := minio.New(endpoint(env("S3_ENDPOINT", "minio:9000")), &minio.Options{Creds: credentials.NewStaticV4(requiredEnv("S3_ACCESS_KEY"), requiredEnv("S3_SECRET_KEY"), ""), Secure: env("S3_USE_SSL", "false") == "true"})
	if err != nil {
		panic(err)
	}
	bucket := env("S3_BUCKET_NAME", "media-bucket")
	var objects int64
	for object := range client.ListObjects(ctx, bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true}) {
		if object.Err != nil {
			panic(object.Err)
		}
		objects++
	}
	fmt.Printf("verified project=%s project_id=%s events=%d evidence_rows=%d evidence_objects=%d prefix=%s\n", *projectKey, projectID, events, evidence, objects, prefix)
	if !*execute {
		fmt.Println("dry-run only")
		return
	}
	for object := range client.ListObjects(ctx, bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true}) {
		if object.Err != nil {
			panic(object.Err)
		}
		if err := client.RemoveObject(ctx, bucket, object.Key, minio.RemoveObjectOptions{}); err != nil {
			panic(err)
		}
	}
	result, err := db.ExecContext(ctx, `DELETE FROM workflow_events WHERE project_id=$1`, projectID)
	if err != nil {
		panic(err)
	}
	deleted, _ := result.RowsAffected()
	fmt.Printf("deleted events=%d evidence_objects=%d\n", deleted, objects)
}
