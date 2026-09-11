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
	baselineThrough := flag.String("baseline-through", "", "record migrations through this verified filename without executing them")
	directory := flag.String("dir", "migrations", "directory containing forward SQL migrations")
	flag.Parse()
	if *baselineThrough != "" && os.Getenv("MIGRATION_BASELINE_CONFIRMED") != "yes" {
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
	if err := migrations.Apply(context.Background(), db, found, *baselineThrough); err != nil {
		log.Fatal(err)
	}
	if *baselineThrough != "" {
		log.Printf("migration state current; verified history baselined through %s", *baselineThrough)
		return
	}
	log.Printf("migration state current (%d files)", len(found))
}
