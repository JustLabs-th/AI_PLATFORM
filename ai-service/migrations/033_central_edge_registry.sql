-- Central Edge Registry: an Edge is owned by the system and may be assigned
-- to at most one project at a time. Existing project bindings are preserved.

ALTER TABLE edges
    ALTER COLUMN project_id DROP NOT NULL;

ALTER TABLE edges
    DROP CONSTRAINT IF EXISTS edges_project_id_fkey;

ALTER TABLE edges
    ADD CONSTRAINT edges_project_id_fkey
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL;

ALTER TABLE edges
    ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS edge_model VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS serial_number VARCHAR(160),
    ADD COLUMN IF NOT EXISTS access_status VARCHAR(20) NOT NULL DEFAULT 'active';

ALTER TABLE edges
    DROP CONSTRAINT IF EXISTS edges_access_status_check;

ALTER TABLE edges
    ADD CONSTRAINT edges_access_status_check
    CHECK (access_status IN ('active', 'disabled'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_edges_serial_number_active
    ON edges(serial_number)
    WHERE serial_number IS NOT NULL AND serial_number <> '' AND deleted_at IS NULL;

UPDATE edges
SET assigned_at = COALESCE(assigned_at, created_at)
WHERE project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_edges_unassigned
    ON edges(created_at DESC)
    WHERE project_id IS NULL AND deleted_at IS NULL;
