-- 004 — add reject_reason to projects
ALTER TABLE projects ADD COLUMN IF NOT EXISTS reject_reason TEXT;
