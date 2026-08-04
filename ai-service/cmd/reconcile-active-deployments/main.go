package main

import (
	"database/sql"
	"fmt"
	"os"

	_ "github.com/lib/pq"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func main() {
	dsn := fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=%s", env("AI_DB_HOST", "localhost"), env("AI_DB_PORT", "5432"), env("AI_DB_USER", "postgres"), env("AI_DB_PASSWORD", ""), env("AI_DB_NAME", "ai_db"), env("AI_DB_SSLMODE", "disable"))
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		panic(err)
	}
	defer db.Close()
	result, err := db.Exec(`WITH ranked AS (
	 SELECT d.id, row_number() OVER (
	   PARTITION BY d.edge_id, v.workflow_id
	   ORDER BY v.version_num DESC, d.updated_at DESC
	 ) AS position
	 FROM workflow_deployments d
	 JOIN workflow_versions v ON v.id=d.workflow_version_id
	 WHERE d.status NOT IN ('removed','remove_pending')
	)
	UPDATE workflow_deployments d
	SET status='remove_pending', updated_at=NOW()
	FROM ranked r
	WHERE d.id=r.id AND r.position > 1`)
	if err != nil {
		panic(err)
	}
	count, _ := result.RowsAffected()
	fmt.Printf("retired %d stale deployments\n", count)
}
