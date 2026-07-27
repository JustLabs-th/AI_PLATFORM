-- 015 — Replace old Process Flow tables with Python Tool Workflow system

-- Drop old Process Flow tables (no FK referencing them from other features)
DROP INDEX IF EXISTS idx_workflows_one_active_per_project;
DROP TABLE IF EXISTS workflow_versions CASCADE;
DROP TABLE IF EXISTS workflows CASCADE;

-- ── Core Workflow ──────────────────────────────────────────────────────────────

CREATE TABLE workflows (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id   UUID         NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    workflow_key VARCHAR(100) NOT NULL,
    name         VARCHAR(255) NOT NULL,
    description  TEXT         NOT NULL DEFAULT '',
    status       VARCHAR(20)  NOT NULL DEFAULT 'draft',
    draft_json   JSONB        NOT NULL DEFAULT '{
      "schema_version": 1,
      "nodes": [],
      "edges": []
    }'::jsonb,
    created_by   UUID         NOT NULL,
    updated_by   UUID         NOT NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    UNIQUE(project_id, workflow_key),
    CHECK (status IN ('draft', 'active', 'archived'))
);

CREATE INDEX idx_workflows_project ON workflows(project_id);

-- ── Immutable Published Versions ──────────────────────────────────────────────

CREATE TABLE workflow_versions (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    workflow_id      UUID        NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    version_num      INTEGER     NOT NULL,
    definition_json  JSONB       NOT NULL,
    change_note      TEXT        NOT NULL DEFAULT '',
    definition_sha256 VARCHAR(64) NOT NULL,
    created_by       UUID        NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE(workflow_id, version_num),
    UNIQUE(workflow_id, definition_sha256)
);

CREATE INDEX idx_workflow_versions_workflow ON workflow_versions(workflow_id, version_num DESC);

-- ── Interactive Runtime Sessions ───────────────────────────────────────────────

CREATE TABLE workflow_runtime_sessions (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    workflow_id      UUID        NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    user_id          UUID        NOT NULL,
    status           VARCHAR(20) NOT NULL DEFAULT 'starting',
    runtime_id       VARCHAR(255),
    started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    stopped_at       TIMESTAMPTZ,
    last_error       TEXT,

    CHECK (status IN ('starting', 'ready', 'running', 'stopping', 'stopped', 'failed', 'expired'))
);

CREATE INDEX idx_workflow_sessions_workflow ON workflow_runtime_sessions(workflow_id);
CREATE INDEX idx_workflow_sessions_user     ON workflow_runtime_sessions(user_id);

-- ── Executions (Block Run / Run All / Deployed) ────────────────────────────────

CREATE TABLE workflow_executions (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id          UUID        REFERENCES workflow_runtime_sessions(id) ON DELETE SET NULL,
    workflow_id         UUID        NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    workflow_version_id UUID        REFERENCES workflow_versions(id) ON DELETE SET NULL,
    execution_type      VARCHAR(20) NOT NULL,
    block_id            VARCHAR(100),
    status              VARCHAR(20) NOT NULL DEFAULT 'queued',
    started_by          UUID        NOT NULL,
    started_at          TIMESTAMPTZ,
    completed_at        TIMESTAMPTZ,
    duration_ms         BIGINT,
    result_json         JSONB,
    error               TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (execution_type IN ('block', 'run_all', 'deployed')),
    CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'timeout'))
);

CREATE INDEX idx_workflow_executions_session ON workflow_executions(session_id);
CREATE INDEX idx_workflow_executions_workflow ON workflow_executions(workflow_id);

-- ── Execution Logs ─────────────────────────────────────────────────────────────

CREATE TABLE workflow_execution_logs (
    id           BIGSERIAL   PRIMARY KEY,
    execution_id UUID        NOT NULL REFERENCES workflow_executions(id) ON DELETE CASCADE,
    sequence_num BIGINT      NOT NULL,
    block_id     VARCHAR(100),
    level        VARCHAR(20) NOT NULL,
    message      TEXT        NOT NULL,
    payload      JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE(execution_id, sequence_num)
);

CREATE INDEX idx_workflow_execution_logs ON workflow_execution_logs(execution_id, sequence_num);

-- ── Deployments ────────────────────────────────────────────────────────────────

CREATE TABLE workflow_deployments (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id          UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    workflow_version_id UUID        NOT NULL REFERENCES workflow_versions(id) ON DELETE RESTRICT,
    edge_id             UUID        NOT NULL REFERENCES edges(id) ON DELETE CASCADE,
    model_version_id    UUID        REFERENCES model_versions(id) ON DELETE RESTRICT,

    desired_revision    INTEGER     NOT NULL DEFAULT 1,
    deployed_revision   INTEGER     NOT NULL DEFAULT 0,
    status              VARCHAR(30) NOT NULL DEFAULT 'pending',
    config_overrides    JSONB       NOT NULL DEFAULT '{}'::jsonb,
    secret_bindings     JSONB       NOT NULL DEFAULT '{}'::jsonb,

    deployed_at         TIMESTAMPTZ,
    last_heartbeat_at   TIMESTAMPTZ,
    last_error          TEXT,
    created_by          UUID        NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE(edge_id, workflow_version_id),
    CHECK (status IN (
        'pending', 'deploying', 'deployed', 'running', 'stopped',
        'failed', 'offline', 'remove_pending', 'removed'
    ))
);

CREATE INDEX idx_workflow_deployments_project ON workflow_deployments(project_id);
CREATE INDEX idx_workflow_deployments_edge    ON workflow_deployments(edge_id);
