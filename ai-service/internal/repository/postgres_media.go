package repository

import (
	"ai-service/internal/domain"
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/jmoiron/sqlx"
)

type postgresMediaRepo struct {
	db *sqlx.DB
}

func NewPostgresMediaRepo(db *sqlx.DB) MediaRepository {
	return &postgresMediaRepo{db: db}
}

// ── Datasets ─────────────────────────────────────────────────────────────────

func (r *postgresMediaRepo) CreateDataset(ctx context.Context, d *domain.Dataset) error {
	q := `INSERT INTO datasets (project_id, name, description, created_by)
	      VALUES ($1, $2, $3, $4)
	      RETURNING id, created_at, updated_at`
	return r.db.QueryRowContext(ctx, q, d.ProjectID, d.Name, d.Description, d.CreatedBy).
		Scan(&d.ID, &d.CreatedAt, &d.UpdatedAt)
}

func (r *postgresMediaRepo) GetDatasetByID(ctx context.Context, id string) (*domain.Dataset, error) {
	var d domain.Dataset
	err := r.db.GetContext(ctx, &d, `SELECT * FROM datasets WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &d, err
}

func (r *postgresMediaRepo) ListDatasets(ctx context.Context, projectID string) ([]domain.Dataset, error) {
	var rows []domain.Dataset
	err := r.db.SelectContext(ctx, &rows,
		`SELECT * FROM datasets WHERE project_id = $1 ORDER BY created_at DESC`, projectID)
	return rows, err
}

func (r *postgresMediaRepo) DeleteDataset(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM datasets WHERE id = $1`, id)
	return err
}

// ── Labels ───────────────────────────────────────────────────────────────────

func (r *postgresMediaRepo) CreateLabel(ctx context.Context, l *domain.Label) error {
	q := `INSERT INTO labels (project_id, name, color) VALUES ($1, $2, $3) RETURNING id, created_at`
	return r.db.QueryRowContext(ctx, q, l.ProjectID, l.Name, l.Color).
		Scan(&l.ID, &l.CreatedAt)
}

func (r *postgresMediaRepo) ListLabels(ctx context.Context, projectID string) ([]domain.Label, error) {
	var rows []domain.Label
	err := r.db.SelectContext(ctx, &rows,
		`SELECT * FROM labels WHERE project_id = $1 ORDER BY name`, projectID)
	return rows, err
}

func (r *postgresMediaRepo) UpdateLabel(ctx context.Context, l *domain.Label) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE labels SET name=$1, color=$2 WHERE id=$3`,
		l.Name, l.Color, l.ID)
	return err
}

func (r *postgresMediaRepo) DeleteLabel(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM labels WHERE id = $1`, id)
	return err
}

// ── Images ───────────────────────────────────────────────────────────────────

func (r *postgresMediaRepo) CreateImage(ctx context.Context, img *domain.Image) error {
	q := `INSERT INTO images (dataset_id, storage_key, storage_bucket, filename, content_type, width, height, size_bytes)
	      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
	      RETURNING id, created_at`
	return r.db.QueryRowContext(ctx, q,
		img.DatasetID, img.StorageKey, img.StorageBucket,
		img.Filename, img.ContentType, img.Width, img.Height, img.SizeBytes,
	).Scan(&img.ID, &img.CreatedAt)
}

func (r *postgresMediaRepo) GetImageByID(ctx context.Context, id string) (*domain.Image, error) {
	var img domain.Image
	err := r.db.GetContext(ctx, &img, `SELECT * FROM images WHERE id = $1`, id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &img, err
}

func (r *postgresMediaRepo) ListImages(ctx context.Context, datasetID string, limit, offset int) ([]domain.ImageWithCount, int, error) {
	var total int
	if err := r.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM images WHERE dataset_id = $1`, datasetID,
	).Scan(&total); err != nil {
		return nil, 0, err
	}

	q := `SELECT i.*,
	             (SELECT COUNT(*) FROM annotations a WHERE a.image_id = i.id) AS annotation_count
	      FROM images i
	      WHERE i.dataset_id = $1
	      ORDER BY i.created_at DESC
	      LIMIT $2 OFFSET $3`
	var rows []domain.ImageWithCount
	err := r.db.SelectContext(ctx, &rows, q, datasetID, limit, offset)
	return rows, total, err
}

func (r *postgresMediaRepo) DatasetLabelStats(ctx context.Context, datasetID string) (*domain.DatasetLabelStats, error) {
	stats := &domain.DatasetLabelStats{Labels: []domain.LabelCount{}}
	if err := r.db.QueryRowContext(ctx,
		`SELECT COUNT(*),
		        COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM annotations a WHERE a.image_id = i.id))
		 FROM images i
		 WHERE i.dataset_id = $1`, datasetID,
	).Scan(&stats.TotalImages, &stats.LabeledImages); err != nil {
		return nil, err
	}

	q := `SELECT a.label_id,
	             COALESCE(l.name, '') AS label_name,
	             COUNT(*) AS count,
	             COUNT(DISTINCT a.image_id) AS image_count
	      FROM annotations a
	      JOIN images i ON i.id = a.image_id
	      LEFT JOIN labels l ON l.id = a.label_id
	      WHERE i.dataset_id = $1
	      GROUP BY a.label_id, l.name
	      ORDER BY count DESC, label_name`
	if err := r.db.SelectContext(ctx, &stats.Labels, q, datasetID); err != nil {
		return nil, err
	}
	for _, l := range stats.Labels {
		stats.TotalObjects += l.Count
	}
	return stats, nil
}

func (r *postgresMediaRepo) DeleteImage(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM images WHERE id = $1`, id)
	return err
}

func (r *postgresMediaRepo) CountImagesByDataset(ctx context.Context, datasetIDs []string) (map[string]int, error) {
	if len(datasetIDs) == 0 {
		return map[string]int{}, nil
	}
	ids := make([]interface{}, len(datasetIDs))
	for i, id := range datasetIDs {
		ids[i] = id
	}
	query, args, err := sqlx.In(
		`SELECT dataset_id, COUNT(*) FROM images WHERE dataset_id IN (?) GROUP BY dataset_id`, ids,
	)
	if err != nil {
		return nil, err
	}
	query = r.db.Rebind(query)
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make(map[string]int)
	for rows.Next() {
		var did string
		var cnt int
		if err := rows.Scan(&did, &cnt); err != nil {
			return nil, err
		}
		result[did] = cnt
	}
	return result, rows.Err()
}

// ── Annotations ──────────────────────────────────────────────────────────────

func (r *postgresMediaRepo) CreateAnnotation(ctx context.Context, a *domain.Annotation) error {
	bboxJSON, err := marshalBBox(a.BBox)
	if err != nil {
		return err
	}
	polygonJSON, err := marshalPolygon(a.Polygon)
	if err != nil {
		return err
	}
	src := a.Source
	if src == "" {
		src = "manual"
	}
	q := `INSERT INTO annotations (image_id, label_id, bbox, polygon, source, job_id)
	      VALUES ($1, $2, $3, $4, $5, $6)
	      RETURNING id, created_at, updated_at`
	return r.db.QueryRowContext(ctx, q, a.ImageID, a.LabelID, bboxJSON, polygonJSON, src, a.JobID).
		Scan(&a.ID, &a.CreatedAt, &a.UpdatedAt)
}

func (r *postgresMediaRepo) listAnnotationRows(ctx context.Context, q string, args ...any) ([]domain.Annotation, error) {
	var rows []domain.AnnotationRow
	if err := r.db.SelectContext(ctx, &rows, q, args...); err != nil {
		return nil, err
	}
	out := make([]domain.Annotation, len(rows))
	for i, row := range rows {
		a, err := domain.RowToAnnotation(row)
		if err != nil {
			return nil, err
		}
		out[i] = a
	}
	return out, nil
}

func (r *postgresMediaRepo) ListAnnotations(ctx context.Context, imageID string) ([]domain.Annotation, error) {
	q := `SELECT a.id, a.image_id, a.label_id, l.name AS label_name,
	             a.bbox, a.polygon, COALESCE(a.source, 'manual') AS source, a.job_id,
	             a.created_at, a.updated_at
	      FROM annotations a
	      LEFT JOIN labels l ON l.id = a.label_id
	      WHERE a.image_id = $1
	      ORDER BY a.created_at ASC`
	return r.listAnnotationRows(ctx, q, imageID)
}

func (r *postgresMediaRepo) ListAnnotationsByJobID(ctx context.Context, jobID string) ([]domain.Annotation, error) {
	q := `SELECT a.id, a.image_id, a.label_id, l.name AS label_name,
	             a.bbox, a.polygon, COALESCE(a.source, 'manual') AS source, a.job_id,
	             a.created_at, a.updated_at
	      FROM annotations a
	      LEFT JOIN labels l ON l.id = a.label_id
	      WHERE a.job_id = $1
	      ORDER BY a.image_id, a.created_at ASC`
	return r.listAnnotationRows(ctx, q, jobID)
}

func (r *postgresMediaRepo) UpdateAnnotation(ctx context.Context, a *domain.Annotation) error {
	bboxJSON, err := marshalBBox(a.BBox)
	if err != nil {
		return err
	}
	polygonJSON, err := marshalPolygon(a.Polygon)
	if err != nil {
		return err
	}
	_, err = r.db.ExecContext(ctx,
		`UPDATE annotations SET label_id = $2, bbox = $3, polygon = $4, source = $5, updated_at = NOW() WHERE id = $1`,
		a.ID, a.LabelID, bboxJSON, polygonJSON, a.Source,
	)
	return err
}

func (r *postgresMediaRepo) DeleteAnnotation(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM annotations WHERE id = $1`, id)
	return err
}

func (r *postgresMediaRepo) DeleteAnnotationsByImage(ctx context.Context, imageID string) error {
	_, err := r.db.ExecContext(ctx, `DELETE FROM annotations WHERE image_id = $1`, imageID)
	return err
}

func (r *postgresMediaRepo) ReplaceAnnotations(ctx context.Context, imageID string, annotations []*domain.Annotation) error {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() // Safe to call if already committed

	_, err = tx.ExecContext(ctx, `DELETE FROM annotations WHERE image_id = $1`, imageID)
	if err != nil {
		return err
	}

	if len(annotations) > 0 {
		q := `INSERT INTO annotations (id, image_id, label_id, bbox, polygon, source)
		      VALUES (:id, :image_id, :label_id, :bbox, :polygon, :source)`
		
		// Map domain.Annotation to a flat struct for NamedExec
		type annRow struct {
			ID      string  `db:"id"`
			ImageID string  `db:"image_id"`
			LabelID *string `db:"label_id"`
			BBox    []byte  `db:"bbox"`
			Polygon []byte  `db:"polygon"`
			Source  string  `db:"source"`
		}
		
		rows := make([]annRow, len(annotations))
		for i, a := range annotations {
			bboxJSON, err := marshalBBox(a.BBox)
			if err != nil {
				return err
			}
			polygonJSON, err := marshalPolygon(a.Polygon)
			if err != nil {
				return err
			}
			src := a.Source
			if src == "" {
				src = "manual"
			}
			rows[i] = annRow{
				ID:      a.ID, // We need to generate IDs in usecase!
				ImageID: imageID,
				LabelID: a.LabelID,
				BBox:    bboxJSON,
				Polygon: polygonJSON,
				Source:  src,
			}
		}

		_, err = tx.NamedExecContext(ctx, q, rows)
		if err != nil {
			return err
		}
	}

	return tx.Commit()
}

// ── Export (for training worker) ─────────────────────────────────────────────

func (r *postgresMediaRepo) ExportDatasetImages(ctx context.Context, datasetID string) ([]ExportImage, error) {
	var rows []ExportImage
	err := r.db.SelectContext(ctx, &rows,
		`SELECT id, storage_key, storage_bucket, width, height FROM images WHERE dataset_id = $1 ORDER BY created_at`,
		datasetID)
	return rows, err
}

func (r *postgresMediaRepo) ExportDatasetAnnotations(ctx context.Context, datasetID string) ([]ExportAnnotation, error) {
	var rows []ExportAnnotation
	err := r.db.SelectContext(ctx, &rows,
		`SELECT a.id, a.image_id, a.label_id, a.bbox, a.polygon
		 FROM annotations a
		 JOIN images i ON i.id = a.image_id
		 WHERE i.dataset_id = $1`,
		datasetID)
	return rows, err
}

func marshalBBox(bbox *domain.BBox) ([]byte, error) {
	if bbox == nil {
		return nil, nil
	}
	return json.Marshal(bbox)
}

func marshalPolygon(polygon []domain.Point) ([]byte, error) {
	if len(polygon) == 0 {
		return nil, nil
	}
	return json.Marshal(polygon)
}

func (r *postgresMediaRepo) CreateImageFromEvent(ctx context.Context, img *domain.Image, src *domain.ImageEventSource) (bool, error) {
	tx, err := r.db.BeginTxx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	var existingID string
	err = tx.QueryRowContext(ctx,
		`SELECT image_id FROM image_event_sources WHERE dataset_id = $1 AND event_id = $2 AND evidence_id = $3`,
		src.DatasetID, src.EventID, src.EvidenceID).Scan(&existingID)
	if err == nil {
		img.ID = existingID
		return true, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}

	if err := tx.QueryRowContext(ctx,
		`INSERT INTO images (dataset_id, storage_key, storage_bucket, filename, content_type, width, height, size_bytes)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		 RETURNING id, created_at`,
		img.DatasetID, img.StorageKey, img.StorageBucket, img.Filename, img.ContentType, img.Width, img.Height, img.SizeBytes,
	).Scan(&img.ID, &img.CreatedAt); err != nil {
		return false, err
	}
	src.ImageID = img.ID
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO image_event_sources
		   (image_id, dataset_id, event_id, evidence_id, event_type, deployment_id, edge_key, camera_key, occurred_at, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
		src.ImageID, src.DatasetID, src.EventID, src.EvidenceID, src.EventType, src.DeploymentID,
		src.EdgeKey, src.CameraKey, src.OccurredAt, src.CreatedBy); err != nil {
		return false, err
	}
	return false, tx.Commit()
}
