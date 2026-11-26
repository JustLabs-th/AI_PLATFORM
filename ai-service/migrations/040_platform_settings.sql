-- 040: platform settings an administrator edits at runtime (Phase 10). One row per setting key.
-- `value` is a JSON string for a plain setting, or a secretbox envelope (AES-256-GCM, bound to the key)
-- for a secret one, so a secret never sits in the table as readable text. Rows are optional: with no row
-- the service falls back to the environment variable it used before, then to the built-in default.
CREATE TABLE IF NOT EXISTS platform_settings (
    key        TEXT PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 100),
    value      JSONB NOT NULL,
    secret     BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by TEXT NOT NULL CHECK (length(updated_by) BETWEEN 1 AND 255),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Who changed what and when. before_value/after_value are NULL for a secret setting: the audit trail
-- records that a secret changed, never what it was or became.
CREATE TABLE IF NOT EXISTS platform_settings_audit (
    id           BIGSERIAL PRIMARY KEY,
    key          TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 100),
    actor        TEXT NOT NULL CHECK (length(actor) BETWEEN 1 AND 255),
    action       TEXT NOT NULL CHECK (action IN ('set', 'clear')),
    secret       BOOLEAN NOT NULL DEFAULT FALSE,
    before_value TEXT,
    after_value  TEXT,
    at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_settings_audit_key_at ON platform_settings_audit (key, at DESC);
