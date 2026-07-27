CREATE TABLE IF NOT EXISTS training_job_metrics (
    job_id     UUID         NOT NULL REFERENCES training_jobs(id) ON DELETE CASCADE,
    epoch      INTEGER      NOT NULL,
    metrics    JSONB        NOT NULL,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    PRIMARY KEY (job_id, epoch)
);
