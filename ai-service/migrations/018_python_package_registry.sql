-- 018 — Python package registry + settings (replaces hardcoded allowlist)

CREATE TABLE IF NOT EXISTS python_package_registry (
    name               TEXT        PRIMARY KEY,
    display_name       TEXT        NOT NULL,
    description        TEXT        NOT NULL DEFAULT '',
    allowed            BOOLEAN     NOT NULL DEFAULT true,
    version_constraint TEXT        NOT NULL DEFAULT '',
    added_by           TEXT        NOT NULL DEFAULT 'system',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS python_package_settings (
    key        TEXT        PRIMARY KEY,
    value      TEXT        NOT NULL,
    updated_by TEXT        NOT NULL DEFAULT 'system',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Intentionally empty. Packages are admitted by an administrator only after
-- their offline wheels have been uploaded and verified. Camera capture and
-- model inference are provided by the native DeepStream runtime, so Python ML
-- packages must not be seeded into Workflow metadata environments.

-- Default settings
INSERT INTO python_package_settings (key, value) VALUES
    ('max_packages_per_workflow', '20'),
    ('allow_unlisted', 'false')
ON CONFLICT (key) DO NOTHING;
