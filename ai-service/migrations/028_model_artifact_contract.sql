ALTER TABLE model_versions
    ADD COLUMN IF NOT EXISTS task_type VARCHAR NOT NULL DEFAULT 'detect',
    ADD COLUMN IF NOT EXISTS output_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE model_versions
    DROP CONSTRAINT IF EXISTS model_versions_task_type_check;

ALTER TABLE model_versions
    ADD CONSTRAINT model_versions_task_type_check
    CHECK (task_type IN ('detect', 'pose'));
