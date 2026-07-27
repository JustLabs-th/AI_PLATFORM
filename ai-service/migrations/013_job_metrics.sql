-- Store latest training metrics on the job row itself so GET /v1/jobs/{id}
-- can return them without joining model_versions.
ALTER TABLE training_jobs
    ADD COLUMN IF NOT EXISTS metrics JSONB;
