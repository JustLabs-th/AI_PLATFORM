-- 006 — enforce one non-archived Process Flow diagram per project
-- (prevents the GetOrCreate race from creating duplicate rows)
CREATE UNIQUE INDEX IF NOT EXISTS idx_workflows_one_active_per_project
    ON workflows (project_id)
    WHERE status <> 'archived';
