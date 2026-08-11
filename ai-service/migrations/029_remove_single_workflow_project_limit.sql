-- Projects may own multiple independent Workflows. The legacy platform
-- allowed only one non-archived Workflow per project; installations whose
-- migrations were applied out of order can still retain this partial unique
-- index even though migration 015 replaced the original Workflow schema.
DROP INDEX IF EXISTS idx_workflows_one_active_per_project;
