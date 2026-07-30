-- 025 — Admin-uploaded Python package files (wheels), served as an internal
-- PEP 503 simple index for Edges that have local network access to
-- ai-service but no public internet. A package must already exist and be
-- allowed in python_package_registry before a file can be attached to it.

CREATE TABLE IF NOT EXISTS python_package_files (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    package_name TEXT        NOT NULL REFERENCES python_package_registry(name) ON DELETE CASCADE,
    filename     TEXT        NOT NULL,
    storage_key  TEXT        NOT NULL,
    size_bytes   BIGINT      NOT NULL,
    sha256       TEXT        NOT NULL,
    uploaded_by  TEXT        NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (package_name, filename)
);

CREATE INDEX IF NOT EXISTS idx_python_package_files_package ON python_package_files(package_name);
