-- Interactive sessions execute an immutable snapshot of the editor definition.
-- Existing placeholder sessions predate execution support and receive an empty
-- object; they cannot execute until a new session is created from the editor.
ALTER TABLE workflow_runtime_sessions
    ADD COLUMN IF NOT EXISTS definition_json JSONB NOT NULL DEFAULT '{}'::jsonb;
