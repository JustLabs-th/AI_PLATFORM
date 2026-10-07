-- Job leases: a claimed job carries a lease the worker renews (heartbeat /
-- progress). A job whose lease expires is requeued or failed by the
-- ai-service sweeper, so a worker that dies mid-job no longer leaves it
-- "running" forever. claim_request_id makes a retried pull replay the jobs
-- the first (lost) response already claimed.
ALTER TABLE training_jobs ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ;
ALTER TABLE training_jobs ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE training_jobs ADD COLUMN IF NOT EXISTS claim_request_id TEXT;

-- Jobs stuck from before leases existed must not be requeued (that would
-- silently restart weeks-old training). Cancelling ones end as cancelled;
-- running ones with no progress for an hour end as failed.
UPDATE training_jobs
   SET status = 'cancelled', error = COALESCE(error, 'cancelled (worker never confirmed; closed by migration 036)'),
       completed_at = NOW(), updated_at = NOW()
 WHERE status = 'cancelling' AND updated_at < NOW() - INTERVAL '1 hour';
UPDATE training_jobs
   SET status = 'failed', error = 'worker stopped reporting (closed by migration 036)',
       completed_at = NOW(), updated_at = NOW()
 WHERE status = 'running' AND updated_at < NOW() - INTERVAL '1 hour';

-- Still-live in-flight jobs get one lease window; a new worker renews it, an
-- old or dead one lets it expire. attempts is set to the cap so the sweeper
-- fails rather than requeues them.
UPDATE training_jobs
   SET lease_expires_at = NOW() + INTERVAL '10 minutes', attempts = 3
 WHERE status IN ('running', 'cancelling') AND lease_expires_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_training_jobs_lease
    ON training_jobs (lease_expires_at) WHERE status IN ('running', 'cancelling');
CREATE INDEX IF NOT EXISTS idx_training_jobs_claim_request
    ON training_jobs (worker_id, claim_request_id) WHERE claim_request_id IS NOT NULL;

-- One model version per training job, and unique version numbers per project
-- (a retried /complete used to create a second version). Production had no
-- duplicates when this was written (checked 2026-10-07).
CREATE UNIQUE INDEX IF NOT EXISTS uq_model_versions_job
    ON model_versions (job_id) WHERE job_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_model_versions_project_version
    ON model_versions (project_id, version_num);
