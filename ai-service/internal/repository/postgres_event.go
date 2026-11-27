package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jmoiron/sqlx"
)

var analyticsFieldPattern = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$`)

func analyticsFieldExpression(field string) (string, error) {
	switch field {
	case "event_type":
		return "event_type", nil
	case "camera_key":
		return "payload->>'camera_key'", nil
	case "edge_key":
		return "COALESCE((SELECT edge_key FROM edges WHERE id=workflow_events.edge_id),'')", nil
	case "source.tool_key":
		return "source->>'tool_key'", nil
	}
	field = strings.TrimPrefix(field, "payload.")
	if !analyticsFieldPattern.MatchString(field) {
		return "", fmt.Errorf("unsupported analytics field")
	}
	parts := strings.Split(field, ".")
	for i := range parts {
		parts[i] = strings.ReplaceAll(parts[i], "'", "")
	}
	return "payload#>>'{" + strings.Join(parts, ",") + "}'", nil
}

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

func (r *postgresEventRepo) ListExpiredEvidence(ctx context.Context, limit int) ([]domain.EventEvidence, error) {
	var out []domain.EventEvidence
	err := r.db.SelectContext(ctx, &out, `
		SELECT ev.id, ev.event_id, ev.kind, ev.status, ev.storage_key, ev.content_type, ev.size_bytes, ev.created_at
		FROM event_evidence ev
		JOIN workflow_events w ON w.event_id = ev.event_id
		WHERE w.expires_at IS NOT NULL AND w.expires_at <= NOW()
		ORDER BY ev.created_at
		LIMIT $1`, limit)
	return out, err
}

func (r *postgresEventRepo) DeleteEventEvidence(ctx context.Context, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	query, args, err := sqlx.In(`DELETE FROM event_evidence WHERE id IN (?)`, ids)
	if err != nil {
		return err
	}
	_, err = r.db.ExecContext(ctx, r.db.Rebind(query), args...)
	return err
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

func (r *postgresEventRepo) QueryEventAnalytics(ctx context.Context, projectID string, q domain.EventAnalyticsQuery) ([]domain.EventAnalyticsPoint, error) {
	query, args, err := buildEventAnalyticsSQL(projectID, q)
	if err != nil {
		return nil, err
	}
	var out []domain.EventAnalyticsPoint
	if err := r.db.SelectContext(ctx, &out, query, args...); err != nil {
		return nil, err
	}
	return out, nil
}

// buildEventAnalyticsSQL turns a validated analytics query into SQL. Field
// names only ever reach the SQL through analyticsFieldExpression; every value
// is a bind parameter.
func buildEventAnalyticsSQL(projectID string, q domain.EventAnalyticsQuery) (string, []any, error) {
	args := []any{projectID, q.Start, q.End}
	where := "project_id=$1 AND occurred_at >= $2 AND occurred_at < $3"
	if q.EventType != "" {
		args = append(args, q.EventType)
		where += " AND event_type=$" + strconv.Itoa(len(args))
	}
	if q.SchemaVersion > 0 {
		args = append(args, q.SchemaVersion)
		where += " AND schema_version=$" + strconv.Itoa(len(args))
	}
	for _, filter := range q.Filters {
		expr, err := analyticsFieldExpression(filter.Field)
		if err != nil {
			return "", nil, err
		}
		args = append(args, fmt.Sprint(filter.Value))
		pos := strconv.Itoa(len(args))
		switch filter.Operator {
		case "eq":
			where += " AND " + expr + "=$" + pos
		case "ne":
			where += " AND COALESCE(" + expr + ",'')<>$" + pos
		case "contains":
			where += " AND COALESCE(" + expr + ",'') ILIKE '%' || $" + pos + " || '%'"
		default:
			return "", nil, fmt.Errorf("unsupported analytics operator")
		}
	}

	keyExpr := ""
	if q.TimeBucket != "" {
		unit := map[string]string{"hour": "hour", "day": "day", "week": "week", "month": "month"}[q.TimeBucket]
		if unit == "" {
			return "", nil, fmt.Errorf("unsupported time bucket")
		}
		keyExpr = "to_char(date_trunc('" + unit + "',occurred_at),'YYYY-MM-DD\"T\"HH24:MI:SSOF')"
	} else if q.Dimension != "" {
		expr, err := analyticsFieldExpression(q.Dimension)
		if err != nil {
			return "", nil, err
		}
		keyExpr = "COALESCE(" + expr + ",'Unknown')"
	}

	valueExpr := "COUNT(*)::double precision"
	if q.Measure != "count" {
		expr, err := analyticsFieldExpression(q.MeasureField)
		if err != nil {
			return "", nil, err
		}
		switch q.Measure {
		case "sum", "avg", "min", "max":
			valueExpr = strings.ToUpper(q.Measure) + "(NULLIF(" + expr + ",'')::double precision)"
		case "distinct_count":
			valueExpr = "COUNT(DISTINCT " + expr + ")::double precision"
		default:
			return "", nil, fmt.Errorf("unsupported analytics measure")
		}
	}
	limit := q.Limit
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if keyExpr == "" {
		// A single total (KPI). PostgreSQL rejects GROUP BY/ORDER BY on a
		// string constant ("non-integer constant"), which made every KPI
		// widget fail; a plain aggregate returns exactly one row, 0 when no
		// Event matches.
		query := "SELECT 'Total' AS key,COALESCE(" + valueExpr + ",0) AS value FROM workflow_events WHERE " + where
		return query, args, nil
	}
	args = append(args, limit)
	query := "SELECT " + keyExpr + " AS key,COALESCE(" + valueExpr + ",0) AS value FROM workflow_events WHERE " + where +
		" GROUP BY " + keyExpr + " ORDER BY " + keyExpr + " LIMIT $" + strconv.Itoa(len(args))
	return query, args, nil
}

func nullableJSON(value []byte) any {
	if len(value) == 0 {
		return nil
	}
	return value
}
