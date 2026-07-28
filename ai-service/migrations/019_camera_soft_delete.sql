-- Camera repositories have always used soft-delete queries, but the original
-- camera table did not include the corresponding column.

ALTER TABLE cameras
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_cameras_active_edge
    ON cameras(edge_id)
    WHERE deleted_at IS NULL;
