CREATE TABLE IF NOT EXISTS edge_agent_releases (
    id UUID PRIMARY KEY,
    version TEXT NOT NULL CHECK (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
    runtime_fingerprint TEXT NOT NULL,
    architecture TEXT NOT NULL CHECK (architecture = 'arm64'),
    sha256 TEXT NOT NULL UNIQUE CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    signature TEXT NOT NULL,
    key_id TEXT NOT NULL CHECK (key_id ~ '^[0-9a-f]{64}$'),
    object_key TEXT NOT NULL UNIQUE,
    size_bytes BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 268435456),
    created_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (version, runtime_fingerprint, architecture)
);
CREATE TABLE IF NOT EXISTS edge_update_policies (
    edge_id UUID PRIMARY KEY REFERENCES edges(id) ON DELETE CASCADE,
    mode TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual', 'auto_idle')),
    updated_by TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS edge_update_jobs (
    id UUID PRIMARY KEY,
    edge_id UUID NOT NULL REFERENCES edges(id) ON DELETE CASCADE,
    release_id UUID NOT NULL REFERENCES edge_agent_releases(id) ON DELETE RESTRICT,
    version TEXT NOT NULL,
    trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'auto_idle')),
    state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN (
      'queued','deferred','downloading','verifying','installed_unverified','succeeded','failed','rolled_back')),
    error_code TEXT NOT NULL DEFAULT '' CHECK (length(error_code) <= 64),
    allow_downgrade BOOLEAN NOT NULL DEFAULT FALSE,
    requested_by TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS edge_update_one_active ON edge_update_jobs(edge_id)
 WHERE state NOT IN ('succeeded','failed','rolled_back');
CREATE INDEX IF NOT EXISTS edge_update_history ON edge_update_jobs(edge_id, created_at DESC);
CREATE INDEX IF NOT EXISTS edge_release_compatibility ON edge_agent_releases(runtime_fingerprint, architecture, created_at DESC);
CREATE TABLE IF NOT EXISTS edge_update_audit (
    id BIGSERIAL PRIMARY KEY,
    edge_id UUID REFERENCES edges(id) ON DELETE SET NULL,
    release_id UUID REFERENCES edge_agent_releases(id) ON DELETE RESTRICT,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS edge_update_audit_edge ON edge_update_audit(edge_id, created_at DESC);
