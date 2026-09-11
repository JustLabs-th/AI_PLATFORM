-- Repair environments where 030 was not applied before later migrations.
ALTER TABLE workflow_runtime_sessions
    ADD COLUMN IF NOT EXISTS definition_json JSONB NOT NULL DEFAULT '{}'::jsonb;
