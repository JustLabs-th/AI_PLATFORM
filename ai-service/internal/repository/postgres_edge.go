package repository

import (
	"ai-service/internal/domain"
	"context"

	"github.com/jmoiron/sqlx"
)

type postgresEdgeRepo struct {
	db *sqlx.DB
}

func NewPostgresEdgeRepo(db *sqlx.DB) EdgeRepository {
	return &postgresEdgeRepo{db: db}
}

// ── Edge ────────────────────────────────────────────────────────────────────

func (r *postgresEdgeRepo) CreateEdge(ctx context.Context, e *domain.Edge) error {
	q := `INSERT INTO edges
		(project_id, edge_key, name, edge_model, serial_number, device_type, api_token_hash, status, access_status)
		VALUES (:project_id, :edge_key, :name, :edge_model, :serial_number, :device_type, :api_token_hash, :status, :access_status)
		RETURNING id, created_at, updated_at`
	rows, err := r.db.NamedQueryContext(ctx, q, e)
	if err != nil {
		return err
	}
	defer rows.Close()
	if rows.Next() {
		return rows.Scan(&e.ID, &e.CreatedAt, &e.UpdatedAt)
	}
	return nil
}

func (r *postgresEdgeRepo) GetEdgeByID(ctx context.Context, id string) (*domain.Edge, error) {
	var e domain.Edge
	err := r.db.GetContext(ctx, &e, `SELECT * FROM edges WHERE id=$1 AND deleted_at IS NULL`, id)
	if err != nil {
		return nil, handleNotFound(err)
	}
	return &e, nil
}

func (r *postgresEdgeRepo) GetEdgeByKey(ctx context.Context, key string) (*domain.Edge, error) {
	var e domain.Edge
	err := r.db.GetContext(ctx, &e, `SELECT * FROM edges WHERE edge_key=$1 AND deleted_at IS NULL`, key)
	if err != nil {
		return nil, handleNotFound(err)
	}
	return &e, nil
}

func (r *postgresEdgeRepo) GetEdgeByTokenHash(ctx context.Context, hash string) (*domain.Edge, error) {
	var e domain.Edge
	err := r.db.GetContext(ctx, &e, `SELECT * FROM edges WHERE api_token_hash=$1 AND deleted_at IS NULL`, hash)
	if err != nil {
		return nil, handleNotFound(err)
	}
	return &e, nil
}

func (r *postgresEdgeRepo) ListEdges(ctx context.Context, projectID string) ([]domain.Edge, error) {
	var edges []domain.Edge
	err := r.db.SelectContext(ctx, &edges,
		`SELECT * FROM edges WHERE project_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC`, projectID)
	return edges, err
}

func (r *postgresEdgeRepo) ListAllEdges(ctx context.Context, limit int) ([]domain.Edge, error) {
	if limit <= 0 {
		limit = 50
	}
	var edges []domain.Edge
	err := r.db.SelectContext(ctx, &edges,
		`SELECT * FROM edges WHERE deleted_at IS NULL ORDER BY status DESC, last_heartbeat_at DESC NULLS LAST LIMIT $1`, limit)
	return edges, err
}

func (r *postgresEdgeRepo) UpdateEdgeHeartbeat(ctx context.Context, id string, meta []byte, ip, platform, appVersion, deviceType string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE edges SET last_heartbeat_at=NOW(), last_heartbeat_ip=$1, last_heartbeat_meta=$2,
		 platform=COALESCE(NULLIF($3,''),platform), app_version=COALESCE(NULLIF($4,''),app_version),
		 device_type=COALESCE(NULLIF($5,''),device_type), updated_at=NOW() WHERE id=$6`,
		ip, meta, platform, appVersion, deviceType, id)
	return err
}

func (r *postgresEdgeRepo) UpdateEdgeStatus(ctx context.Context, id, status string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE edges SET status=$1, updated_at=NOW() WHERE id=$2`, status, id)
	return err
}

func (r *postgresEdgeRepo) UpdateEdgeToken(ctx context.Context, id, tokenHash string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE edges SET api_token_hash=$1, updated_at=NOW() WHERE id=$2`, tokenHash, id)
	return err
}

func (r *postgresEdgeRepo) AssignEdgeToProject(ctx context.Context, id, projectID, assignedBy string) error {
	_, err := r.db.ExecContext(ctx, `UPDATE edges
		SET project_id=$1, assigned_by=$2, assigned_at=NOW(), updated_at=NOW()
		WHERE id=$3 AND deleted_at IS NULL`, projectID, assignedBy, id)
	return err
}

func (r *postgresEdgeRepo) UnassignEdgeFromProject(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx, `UPDATE edges
		SET project_id=NULL, assigned_by=NULL, assigned_at=NULL, updated_at=NOW()
		WHERE id=$1 AND deleted_at IS NULL`, id)
	return err
}

func (r *postgresEdgeRepo) UpdateEdgeAccess(ctx context.Context, id, accessStatus string) error {
	_, err := r.db.ExecContext(ctx, `UPDATE edges
		SET access_status=$1, status=CASE WHEN $1='disabled' THEN 'offline' ELSE status END, updated_at=NOW()
		WHERE id=$2 AND deleted_at IS NULL`, accessStatus, id)
	return err
}

func (r *postgresEdgeRepo) UpdateEdgeName(ctx context.Context, id, name string) error {
	_, err := r.db.ExecContext(ctx, `UPDATE edges SET name=$1, updated_at=NOW() WHERE id=$2 AND deleted_at IS NULL`, name, id)
	return err
}

func (r *postgresEdgeRepo) HasActiveEdgeDeployments(ctx context.Context, id string) (bool, error) {
	var active bool
	err := r.db.GetContext(ctx, &active, `SELECT EXISTS (
		SELECT 1 FROM workflow_deployments
		WHERE edge_id=$1 AND status NOT IN ('stopped', 'failed', 'removed')
	)`, id)
	return active, err
}

func (r *postgresEdgeRepo) HasLiveWorkflow(ctx context.Context, id string) (bool, error) {
	var bound bool
	err := r.db.GetContext(ctx, &bound,
		`SELECT EXISTS (SELECT 1 FROM workflows WHERE edge_id = $1 AND status <> 'archived')`, id)
	return bound, err
}

func (r *postgresEdgeRepo) ListAllEdgesWithDetails(ctx context.Context, limit int) ([]domain.EdgeWithCameras, error) {
	if limit <= 0 {
		limit = 50
	}
	type edgeRow struct {
		domain.Edge
		ProjectName string `db:"project_name"`
		ProjectKey  string `db:"project_key"`
	}
	var rows []edgeRow
	err := r.db.SelectContext(ctx, &rows, `
		SELECT e.*, COALESCE(p.name, '') AS project_name, COALESCE(p.project_key, '') AS project_key
		FROM edges e
		LEFT JOIN projects p ON p.id = e.project_id
		WHERE e.deleted_at IS NULL
		ORDER BY e.status DESC, e.last_heartbeat_at DESC NULLS LAST
		LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return []domain.EdgeWithCameras{}, nil
	}

	// collect edge IDs for bulk camera fetch
	ids := make([]string, len(rows))
	for i, r := range rows {
		ids[i] = r.ID
	}
	query, args, err := sqlx.In(`SELECT * FROM cameras WHERE edge_id IN (?) AND deleted_at IS NULL ORDER BY created_at ASC`, ids)
	if err != nil {
		return nil, err
	}
	query = r.db.Rebind(query)
	var cameras []domain.Camera
	if err := r.db.SelectContext(ctx, &cameras, query, args...); err != nil {
		return nil, err
	}

	// index cameras by edge_id
	camByEdge := make(map[string][]domain.Camera)
	for _, c := range cameras {
		camByEdge[c.EdgeID] = append(camByEdge[c.EdgeID], c)
	}

	result := make([]domain.EdgeWithCameras, len(rows))
	for i, row := range rows {
		result[i] = domain.EdgeWithCameras{
			Edge:        row.Edge,
			Cameras:     camByEdge[row.ID],
			ProjectName: row.ProjectName,
			ProjectKey:  row.ProjectKey,
		}
		if result[i].Cameras == nil {
			result[i].Cameras = []domain.Camera{}
		}
	}
	return result, nil
}

func (r *postgresEdgeRepo) DeleteEdge(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE edges SET deleted_at=NOW() WHERE id=$1`, id)
	return err
}

// ── Camera ──────────────────────────────────────────────────────────────────

func (r *postgresEdgeRepo) CreateCamera(ctx context.Context, c *domain.Camera) error {
	q := `INSERT INTO cameras (edge_id, camera_key, rtsp_url, enabled, status)
		VALUES (:edge_id, :camera_key, :rtsp_url, :enabled, :status)
		RETURNING id, created_at, updated_at`
	rows, err := r.db.NamedQueryContext(ctx, q, c)
	if err != nil {
		return err
	}
	defer rows.Close()
	if rows.Next() {
		return rows.Scan(&c.ID, &c.CreatedAt, &c.UpdatedAt)
	}
	return nil
}

func (r *postgresEdgeRepo) GetCameraByID(ctx context.Context, id string) (*domain.Camera, error) {
	var c domain.Camera
	err := r.db.GetContext(ctx, &c, `SELECT * FROM cameras WHERE id=$1 AND deleted_at IS NULL`, id)
	if err != nil {
		return nil, handleNotFound(err)
	}
	return &c, nil
}

func (r *postgresEdgeRepo) ListCameras(ctx context.Context, edgeID string) ([]domain.Camera, error) {
	var cameras []domain.Camera
	err := r.db.SelectContext(ctx, &cameras,
		`SELECT * FROM cameras WHERE edge_id=$1 AND deleted_at IS NULL ORDER BY created_at ASC`, edgeID)
	return cameras, err
}

func (r *postgresEdgeRepo) GetCameraByKey(ctx context.Context, edgeID, cameraKey string) (*domain.Camera, error) {
	var c domain.Camera
	err := r.db.GetContext(ctx, &c, `SELECT * FROM cameras WHERE edge_id=$1 AND camera_key=$2 AND deleted_at IS NULL`, edgeID, cameraKey)
	if err != nil {
		return nil, handleNotFound(err)
	}
	return &c, nil
}

func (r *postgresEdgeRepo) UpdateCamera(ctx context.Context, c *domain.Camera) error {
	q := `UPDATE cameras SET 
		rtsp_url=:rtsp_url, 
		enabled=:enabled, 
		status=:status, 
		last_seen_at=:last_seen_at, 
		last_verified_at=:last_verified_at, 
		last_verify_reason=:last_verify_reason, 
		updated_at=NOW() 
		WHERE id=:id`
	_, err := r.db.NamedExecContext(ctx, q, c)
	return err
}

func (r *postgresEdgeRepo) UpdateCameraStatus(ctx context.Context, cameraKey, status string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE cameras SET status=$1, updated_at=NOW() WHERE camera_key=$2`, status, cameraKey)
	return err
}

func (r *postgresEdgeRepo) DeleteCamera(ctx context.Context, id string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE cameras SET deleted_at=NOW() WHERE id=$1`, id)
	return err
}
