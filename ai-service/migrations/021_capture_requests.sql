-- Edge-initiated camera capture: a browser requests a preview snapshot or a
-- dataset capture, ai-service hands the job to the owning Edge via a fast
-- long-poll queue, and the Edge reports the result back.

CREATE TABLE IF NOT EXISTS capture_requests (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    edge_id             UUID NOT NULL REFERENCES edges(id) ON DELETE CASCADE,
    camera_id           UUID NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
    dataset_id          UUID REFERENCES datasets(id) ON DELETE SET NULL, -- NULL = preview only
    kind                VARCHAR(20) NOT NULL CHECK (kind IN ('snapshot', 'dataset_capture')),
    status              VARCHAR(20) NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending', 'in_progress', 'succeeded', 'failed', 'timeout')),
    requested_by        UUID NOT NULL REFERENCES users(id),
    result_image_id     UUID REFERENCES images(id) ON DELETE SET NULL,
    result_storage_key  TEXT,
    error_code          VARCHAR(64),
    error_message       TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at          TIMESTAMPTZ NOT NULL,
    CHECK (kind = 'snapshot' OR dataset_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_capture_requests_edge_status
    ON capture_requests(edge_id, status, created_at)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_capture_requests_project
    ON capture_requests(project_id, created_at DESC);
