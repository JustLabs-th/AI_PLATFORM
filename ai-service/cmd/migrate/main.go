package main

import (
	"context"
	"database/sql"
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"

	"ai-service/internal/migrations"
	_ "github.com/lib/pq"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func main() {
	baseline := flag.Bool("baseline", false, "record current migration files without executing them")
	directory := flag.String("dir", "migrations", "directory containing forward SQL migrations")
	flag.Parse()
	if *baseline && os.Getenv("MIGRATION_BASELINE_CONFIRMED") != "yes" {
		log.Fatal("baseline requires MIGRATION_BASELINE_CONFIRMED=yes after schema verification")
	}

	found, err := migrations.Discover(os.DirFS(filepath.Clean(*directory)))
	if err != nil {
		log.Fatal(err)
	}
	dsn := fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=%s",
		env("AI_DB_HOST", "localhost"), env("AI_DB_PORT", "5432"), env("AI_DB_USER", "postgres"),
		os.Getenv("AI_DB_PASSWORD"), env("AI_DB_NAME", "ai_db"), env("AI_DB_SSLMODE", "disable"))
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	if err := db.PingContext(context.Background()); err != nil {
		log.Fatalf("connect database: %v", err)
	}
	if err := migrations.Apply(context.Background(), db, found, *baseline); err != nil {
		log.Fatal(err)
	}
	if *baseline {
		log.Printf("baselined %d migration files", len(found))
		return
	}
	log.Printf("migration state current (%d files)", len(found))
}
