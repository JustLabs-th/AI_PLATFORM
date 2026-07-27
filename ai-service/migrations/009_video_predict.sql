-- 009_video_predict.sql
-- Make dataset_id nullable so predict_video jobs (which have no dataset) can be stored.
ALTER TABLE training_jobs ALTER COLUMN dataset_id DROP NOT NULL;
ALTER TABLE training_jobs DROP CONSTRAINT IF EXISTS training_jobs_dataset_id_fkey;
