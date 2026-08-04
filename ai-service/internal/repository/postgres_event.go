package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"errors"
	"strconv"
	"time"

	"github.com/jmoiron/sqlx"
)

type postgresEventRepo struct {
	db *sqlx.DB
}

func NewPostgresEventRepo(db *sqlx.DB) EventRepository {
	return &postgresEventRepo{db: db}
}

func (r *postgresEventRepo) InsertEvent(ctx context.Context, event *domain.WorkflowEvent, expiresAt *time.Time) (bool, error) {
	result, err := r.db.ExecContext(ctx, `
		INSERT INTO workflow_events (
			event_id, event_type, occurred_at, project_id, workflow_version_id,
			deployment_id, edge_id, schema_version, persistence_mode,
			source, trace, payload, expires_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
		ON CONFLICT (event_id) DO NOTHING`,
		event.EventID, event.EventType, event.OccurredAt, event.ProjectID,
		event.WorkflowVersionID, event.DeploymentID, event.EdgeID,
		event.SchemaVersion, event.PersistenceMode, []byte(event.Source),
		[]byte(event.Trace), nullableJSON([]byte(event.Payload)), expiresAt,
	)
	if err != nil {
		return false, err
	}
	affected, err := result.RowsAffected()
	return affected == 1, err
}

func (r *postgresEventRepo) GetEvent(ctx context.Context, eventID string) (*domain.WorkflowEvent, error) {
	var event domain.WorkflowEvent
	err := r.db.GetContext(ctx, &event, `
		SELECT event_id, event_type, occurred_at, received_at, project_id,
		       workflow_version_id, deployment_id, edge_id,
		       COALESCE((SELECT edge_key FROM edges WHERE id=workflow_events.edge_id), '') AS edge_key,
		       COALESCE((SELECT name FROM edges WHERE id=workflow_events.edge_id), '') AS edge_name, schema_version,
		       persistence_mode, source, trace, payload
		FROM workflow_events WHERE event_id = $1`, eventID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &event, err
}

func (r *postgresEventRepo) ListEvents(ctx context.Context, projectID, eventType, cameraKey, edgeKey string, limit, offset int) ([]domain.WorkflowEvent, int, error) {
	filter := `project_id = $1`
	args := []any{projectID}
	if eventType != "" {
		filter += ` AND event_type = $` + strconv.Itoa(len(args)+1)
		args = append(args, eventType)
	}
	if cameraKey != "" {
		filter += ` AND payload->>'camera_key' = $` + strconv.Itoa(len(args)+1)
		args = append(args, cameraKey)
	}
	if edgeKey != "" {
		filter += ` AND edge_id = (SELECT id FROM edges WHERE project_id = $1 AND edge_key = $` + strconv.Itoa(len(args)+1) + `)`
		args = append(args, edgeKey)
	}

	var total int
	if err := r.db.GetContext(ctx, &total, `SELECT COUNT(*) FROM workflow_events WHERE `+filter, args...); err != nil {
		return nil, 0, err
	}
	args = append(args, limit, offset)
	limitPos := len(args) - 1
	offsetPos := len(args)
	query := `
		SELECT event_id, event_type, occurred_at, received_at, project_id,
		       workflow_version_id, deployment_id, edge_id,
		       COALESCE((SELECT edge_key FROM edges WHERE id=workflow_events.edge_id), '') AS edge_key,
		       COALESCE((SELECT name FROM edges WHERE id=workflow_events.edge_id), '') AS edge_name, schema_version,
		       persistence_mode, source, trace, payload
		FROM workflow_events WHERE ` + filter +
		` ORDER BY occurred_at DESC, event_id DESC
		  LIMIT $` + strconv.Itoa(limitPos) + ` OFFSET $` + strconv.Itoa(offsetPos)
	var events []domain.WorkflowEvent
	if err := r.db.SelectContext(ctx, &events, query, args...); err != nil {
		return nil, 0, err
	}
	return events, total, nil
}

func (r *postgresEventRepo) ListEventTypeSummaries(ctx context.Context, projectID string) ([]domain.EventTypeSummary, error) {
	var out []domain.EventTypeSummary
	err := r.db.SelectContext(ctx, &out, `
		SELECT event_type, schema_version, workflow_version_id,
		       COUNT(*) AS count, MIN(occurred_at) AS first_seen, MAX(occurred_at) AS last_seen
		FROM workflow_events
		WHERE project_id = $1
		GROUP BY event_type, schema_version, workflow_version_id
		ORDER BY event_type, schema_version`,
		projectID)
	return out, err
}

func (r *postgresEventRepo) PurgeExpiredEvents(ctx context.Context) (int64, error) {
	result, err := r.db.ExecContext(ctx, `
		DELETE FROM workflow_events
		WHERE expires_at IS NOT NULL AND expires_at <= NOW()`)
	if err != nil {
		return 0, err
	}
	return result.RowsAffected()
}

func (r *postgresEventRepo) UpsertEventEvidence(ctx context.Context, evidence *domain.EventEvidence) error {
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO event_evidence (id,event_id,kind,status,storage_key,content_type,size_bytes)
		VALUES ($1,$2,$3,$4,$5,$6,$7)
		ON CONFLICT (event_id,kind) DO UPDATE SET status=EXCLUDED.status,
		storage_key=EXCLUDED.storage_key,content_type=EXCLUDED.content_type,
		size_bytes=EXCLUDED.size_bytes,created_at=NOW()`, evidence.ID, evidence.EventID,
		evidence.Kind, evidence.Status, evidence.StorageKey, evidence.ContentType, evidence.SizeBytes)
	return err
}

func (r *postgresEventRepo) ListEventEvidence(ctx context.Context, eventID string) ([]domain.EventEvidence, error) {
	var out []domain.EventEvidence
	err := r.db.SelectContext(ctx, &out, `SELECT id,event_id,kind,status,storage_key,content_type,size_bytes,created_at FROM event_evidence WHERE event_id=$1 ORDER BY kind`, eventID)
	return out, err
}

func nullableJSON(value []byte) any {
	if len(value) == 0 {
		return nil
	}
	return value
}
