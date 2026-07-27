-- Add job_id to annotations so prediction results can be traced to a specific job.
-- Nullable: existing manual/import annotations have no associated job.
ALTER TABLE annotations
    ADD COLUMN IF NOT EXISTS job_id UUID REFERENCES training_jobs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_annotations_job_id ON annotations(job_id) WHERE job_id IS NOT NULL;
