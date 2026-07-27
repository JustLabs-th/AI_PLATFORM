-- 016 — Workflow Python runtime management

-- Add runtime lock columns to published versions
ALTER TABLE workflow_versions
    ADD COLUMN IF NOT EXISTS runtime_lock_json JSONB,
    ADD COLUMN IF NOT EXISTS runtime_hash      VARCHAR(64),
    ADD COLUMN IF NOT EXISTS runtime_status    VARCHAR(20) NOT NULL DEFAULT 'pending';

-- Runtime artifacts (built bundles stored in object storage, one per hash+platform)
CREATE TABLE IF NOT EXISTS workflow_runtime_artifacts (
    id             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    runtime_hash   VARCHAR(64)  NOT NULL,
    python_version VARCHAR(20)  NOT NULL,
    platform       VARCHAR(50)  NOT NULL DEFAULT 'linux/amd64',
    lock_json      JSONB        NOT NULL,
    storage_key    VARCHAR(500),
    checksum       VARCHAR(64),
    status         VARCHAR(20)  NOT NULL DEFAULT 'pending',
    error          TEXT,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),

    UNIQUE(runtime_hash, platform),
    CHECK (status IN ('pending', 'building', 'ready', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_runtime_artifacts_hash ON workflow_runtime_artifacts(runtime_hash);

-- Extend deployment status to include installation lifecycle states
ALTER TABLE workflow_deployments
    DROP CONSTRAINT IF EXISTS workflow_deployments_status_check;

ALTER TABLE workflow_deployments
    ADD CONSTRAINT workflow_deployments_status_check
    CHECK (status IN (
        'pending', 'deploying', 'deployed', 'running', 'stopped',
        'failed', 'offline', 'remove_pending', 'removed',
        'building_runtime', 'downloading', 'installing', 'starting'
    ));

-- Track installation progress reported by the edge
ALTER TABLE workflow_deployments
    ADD COLUMN IF NOT EXISTS install_progress  INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS install_message   TEXT;
