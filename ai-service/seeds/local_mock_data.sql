-- Local development data only.
-- Creates one project, five Edge devices, and five cameras per Edge.
-- Safe to run repeatedly: stable keys are updated and missing cameras are inserted.

BEGIN;

INSERT INTO projects (
    id,
    project_key,
    name,
    description,
    status,
    task_type,
    department,
    created_by
)
VALUES (
    '10000000-0000-0000-0000-000000000001',
    'smart-factory-demo',
    'Smart Factory Demo',
    'Mock project for Workflow, Edge, and camera development.',
    'active',
    'object_detection',
    'AI Platform',
    '10000000-0000-0000-0000-000000000099'
)
ON CONFLICT (project_key) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    status = EXCLUDED.status,
    task_type = EXCLUDED.task_type,
    department = EXCLUDED.department,
    updated_at = NOW();

WITH mock_project AS (
    SELECT id
    FROM projects
    WHERE project_key = 'smart-factory-demo'
),
mock_edges AS (
    SELECT
        edge_no,
        format('20000000-0000-0000-0000-%s', lpad(edge_no::text, 12, '0'))::uuid AS id,
        format('factory-edge-%s', lpad(edge_no::text, 2, '0')) AS edge_key,
        format('Factory Edge %s', lpad(edge_no::text, 2, '0')) AS name,
        format('mock-only-token-hash-edge-%s', lpad(edge_no::text, 2, '0')) AS api_token_hash,
        format('192.0.2.%s', 10 + edge_no) AS heartbeat_ip
    FROM generate_series(1, 5) AS edge_no
)
INSERT INTO edges (
    id,
    project_id,
    edge_key,
    name,
    api_token_hash,
    device_type,
    platform,
    app_version,
    last_heartbeat_at,
    last_heartbeat_ip,
    last_heartbeat_meta,
    status
)
SELECT
    mock_edges.id,
    mock_project.id,
    mock_edges.edge_key,
    mock_edges.name,
    mock_edges.api_token_hash,
    'computer_runtime',
    'linux/amd64',
    'mock-1.0.0',
    NOW(),
    mock_edges.heartbeat_ip,
    jsonb_build_object('source', 'local_mock_data', 'cpu_percent', 20 + mock_edges.edge_no),
    'online'
FROM mock_edges
CROSS JOIN mock_project
ON CONFLICT (edge_key) DO UPDATE SET
    project_id = EXCLUDED.project_id,
    name = EXCLUDED.name,
    device_type = EXCLUDED.device_type,
    platform = EXCLUDED.platform,
    app_version = EXCLUDED.app_version,
    last_heartbeat_at = EXCLUDED.last_heartbeat_at,
    last_heartbeat_ip = EXCLUDED.last_heartbeat_ip,
    last_heartbeat_meta = EXCLUDED.last_heartbeat_meta,
    status = EXCLUDED.status,
    deleted_at = NULL,
    updated_at = NOW();

WITH mock_cameras AS (
    SELECT
        edge_no,
        camera_no,
        format(
            '30000000-0000-0000-0000-%s',
            lpad((((edge_no - 1) * 5) + camera_no)::text, 12, '0')
        )::uuid AS id,
        format('factory-edge-%s', lpad(edge_no::text, 2, '0')) AS edge_key,
        format(
            'edge-%s-camera-%s',
            lpad(edge_no::text, 2, '0'),
            lpad(camera_no::text, 2, '0')
        ) AS camera_key,
        format('Camera %s-%s', lpad(edge_no::text, 2, '0'), lpad(camera_no::text, 2, '0')) AS name,
        format('rtsp://192.0.2.%s:554/mock/camera-%s', 10 + edge_no, camera_no) AS rtsp_url
    FROM generate_series(1, 5) AS edge_no
    CROSS JOIN generate_series(1, 5) AS camera_no
)
INSERT INTO cameras (
    id,
    edge_id,
    camera_key,
    name,
    protocol,
    rtsp_url,
    enabled,
    status,
    last_seen_at,
    last_verified_at,
    last_verify_reason
)
SELECT
    mock_cameras.id,
    edges.id,
    mock_cameras.camera_key,
    mock_cameras.name,
    'rtsp',
    mock_cameras.rtsp_url,
    TRUE,
    'connected',
    NOW(),
    NOW(),
    'local mock camera'
FROM mock_cameras
JOIN edges ON edges.edge_key = mock_cameras.edge_key
WHERE NOT EXISTS (
    SELECT 1
    FROM cameras existing
    WHERE existing.edge_id = edges.id
      AND existing.camera_key = mock_cameras.camera_key
      AND existing.deleted_at IS NULL
)
ON CONFLICT (id) DO UPDATE SET
    edge_id = EXCLUDED.edge_id,
    camera_key = EXCLUDED.camera_key,
    name = EXCLUDED.name,
    protocol = EXCLUDED.protocol,
    rtsp_url = EXCLUDED.rtsp_url,
    enabled = EXCLUDED.enabled,
    status = EXCLUDED.status,
    last_seen_at = EXCLUDED.last_seen_at,
    last_verified_at = EXCLUDED.last_verified_at,
    last_verify_reason = EXCLUDED.last_verify_reason,
    deleted_at = NULL,
    updated_at = NOW();

COMMIT;
