-- 020 — Governed Workflow Event storage

CREATE TABLE IF NOT EXISTS workflow_events (
    event_id             UUID        PRIMARY KEY,
    event_type           VARCHAR(128) NOT NULL,
    occurred_at          TIMESTAMPTZ NOT NULL,
    received_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    project_id           UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    workflow_version_id  UUID        NOT NULL REFERENCES workflow_versions(id) ON DELETE RESTRICT,
    deployment_id        UUID        NOT NULL REFERENCES workflow_deployments(id) ON DELETE CASCADE,
    edge_id              UUID        NOT NULL REFERENCES edges(id) ON DELETE CASCADE,
    schema_version       INTEGER     NOT NULL,
    persistence_mode     VARCHAR(20) NOT NULL,
    source               JSONB       NOT NULL DEFAULT '{}'::jsonb,
    trace                JSONB       NOT NULL DEFAULT '{}'::jsonb,
    payload              JSONB,
    expires_at           TIMESTAMPTZ,

    CHECK (schema_version > 0),
    CHECK (persistence_mode IN ('none', 'full_payload', 'aggregate_only')),
    CHECK (
        (persistence_mode = 'none' AND payload IS NULL)
        OR persistence_mode IN ('full_payload', 'aggregate_only')
    )
);

CREATE INDEX IF NOT EXISTS idx_workflow_events_project_time
    ON workflow_events(project_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_events_project_type_time
    ON workflow_events(project_id, event_type, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_events_expiry
    ON workflow_events(expires_at)
    WHERE expires_at IS NOT NULL;
