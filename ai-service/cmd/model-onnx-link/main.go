package main

import (
	"database/sql"
	"fmt"
	"log"
	"os"

	_ "github.com/lib/pq"
)

func main() {
	if len(os.Args) != 3 {
		log.Fatal("usage: model-onnx-link <model-version-id> <onnx-storage-key>")
	}
	dsn := fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=%s",
		env("AI_DB_HOST", "localhost"), env("AI_DB_PORT", "5432"),
		env("AI_DB_USER", "postgres"), os.Getenv("AI_DB_PASSWORD"),
		env("AI_DB_NAME", "ai_db"), env("AI_DB_SSLMODE", "disable"),
	)
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	result, err := db.Exec(`UPDATE model_versions SET onnx_key = $1 WHERE id = $2`, os.Args[2], os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	rows, err := result.RowsAffected()
	if err != nil {
		log.Fatal(err)
	}
	if rows != 1 {
		log.Fatalf("expected one model version, updated %d", rows)
	}
	log.Printf("linked ONNX artifact to model version %s", os.Args[1])
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}
