-- 005 — add progress_msg to training_jobs (for job status polling UI)
ALTER TABLE training_jobs ADD COLUMN IF NOT EXISTS progress_msg TEXT;
