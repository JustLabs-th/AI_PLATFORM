-- workflow_versions.runtime_hash and workflow_runtime_artifacts.runtime_hash
-- were VARCHAR(64), but CreateRuntimeLock (workflow_runtime.go) always
-- produces a "sha256:"-prefixed 71-character value — every workflow publish
-- with a resolved runtime lock has been failing with a raw Postgres
-- "value too long" 500 as a result. workflow_runtimes.runtime_hash (017)
-- already uses TEXT; match that here instead of re-guessing a fixed width.
ALTER TABLE workflow_versions
    ALTER COLUMN runtime_hash TYPE TEXT;

ALTER TABLE workflow_runtime_artifacts
    ALTER COLUMN runtime_hash TYPE TEXT;
