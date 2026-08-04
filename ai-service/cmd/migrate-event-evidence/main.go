package main

import (
	"database/sql"
	"fmt"
	"os"

	_ "github.com/lib/pq"
)

func env(key, fallback string) string { if v := os.Getenv(key); v != "" { return v }; return fallback }

func main() {
	dsn := fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=%s",
		env("AI_DB_HOST", "localhost"), env("AI_DB_PORT", "5432"), env("AI_DB_USER", "postgres"),
		env("AI_DB_PASSWORD", ""), env("AI_DB_NAME", "ai_db"), env("AI_DB_SSLMODE", "disable"))
	db, err := sql.Open("postgres", dsn); if err != nil { panic(err) }; defer db.Close()
	_, err = db.Exec(`CREATE TABLE IF NOT EXISTS event_evidence (
id UUID PRIMARY KEY,event_id UUID NOT NULL REFERENCES workflow_events(event_id) ON DELETE CASCADE,
kind VARCHAR(32) NOT NULL CHECK (kind IN ('snapshot','object_crop','video')),
status VARCHAR(16) NOT NULL DEFAULT 'ready' CHECK (status IN ('processing','ready','failed')),
storage_key TEXT NOT NULL,content_type VARCHAR(128) NOT NULL,size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(event_id,kind));
CREATE INDEX IF NOT EXISTS idx_event_evidence_event ON event_evidence(event_id);`)
	if err != nil { panic(err) }
	fmt.Println("event evidence migration applied")
}
