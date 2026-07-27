-- =============================================================
-- 003 — add department to projects, update member roles
-- =============================================================

ALTER TABLE projects ADD COLUMN IF NOT EXISTS department VARCHAR(50) NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_projects_department ON projects(department);

-- update role constraint comment (enforce in Go, not DB)
-- roles: viewer | contributor | manager | owner
COMMENT ON COLUMN project_members.role IS 'viewer | contributor | manager | owner';
