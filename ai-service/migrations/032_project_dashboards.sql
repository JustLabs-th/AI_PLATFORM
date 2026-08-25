CREATE TABLE project_dashboards (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    definition  JSONB NOT NULL DEFAULT '{"schema_version":1,"global_filters":{"time_range":"24h"},"widgets":[]}'::jsonb,
    created_by  UUID NOT NULL REFERENCES users(id),
    updated_by  UUID NOT NULL REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, name)
);

CREATE INDEX idx_project_dashboards_project_updated
    ON project_dashboards(project_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_workflow_events_project_occurred
    ON workflow_events(project_id, occurred_at DESC);
