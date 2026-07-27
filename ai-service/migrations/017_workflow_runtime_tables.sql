-- 017 — Dedicated runtime management tables (pip-install-on-edge model)

CREATE TABLE IF NOT EXISTS workflow_runtimes (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    runtime_hash   TEXT        UNIQUE NOT NULL,
    python_version TEXT        NOT NULL,
    platform       TEXT        NOT NULL DEFAULT 'linux/amd64',
    lock_json      JSONB       NOT NULL,
    status         TEXT        NOT NULL DEFAULT 'ready',
    error          TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (status IN ('pending', 'ready', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_workflow_runtimes_hash ON workflow_runtimes(runtime_hash);

CREATE TABLE IF NOT EXISTS workflow_runtime_installations (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    runtime_id UUID        NOT NULL REFERENCES workflow_runtimes(id),
    edge_id    UUID        NOT NULL,
    status     TEXT        NOT NULL DEFAULT 'queued',
    progress   INTEGER     NOT NULL DEFAULT 0,
    message    TEXT,
    error      TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(runtime_id, edge_id),
    CHECK (status IN ('queued', 'resolving', 'downloading', 'installing', 'ready', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_installations_edge_status ON workflow_runtime_installations(edge_id, status);
