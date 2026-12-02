-- One Edge, one Workflow. A workflow belongs to a single Edge from creation; its Camera nodes can
-- only use that Edge's cameras and Deploy needs no Edge choice. The partial unique index enforces
-- "at most one live workflow per Edge" (an archived workflow frees its Edge).

ALTER TABLE workflows
    ADD COLUMN IF NOT EXISTS edge_id UUID REFERENCES edges(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_workflows_edge_live
    ON workflows(edge_id)
    WHERE edge_id IS NOT NULL AND status <> 'archived';

-- Backfill existing workflows whose Camera nodes all point at one Edge of the same project.
-- Where several workflows point at the same Edge, the oldest one keeps it; the rest stay unassigned
-- and are assigned once, by hand, before their next deploy.
WITH camera_edges AS (
    SELECT w.id, w.project_id, w.created_at,
           ARRAY(
               SELECT DISTINCT n->'data'->'config'->>'edge_id'
               FROM jsonb_array_elements(w.draft_json->'nodes') AS n
               WHERE n->'data'->>'toolType' = 'camera'
                 AND COALESCE(n->'data'->'config'->>'edge_id', '') <> ''
           ) AS edge_ids
    FROM workflows w
    WHERE w.edge_id IS NULL
      AND w.status <> 'archived'
      AND jsonb_typeof(w.draft_json->'nodes') = 'array'
), single AS (
    SELECT c.id, c.project_id, c.created_at, c.edge_ids[1]::uuid AS edge_id
    FROM camera_edges c
    WHERE cardinality(c.edge_ids) = 1
      AND c.edge_ids[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
), ranked AS (
    SELECT s.id, s.edge_id,
           ROW_NUMBER() OVER (PARTITION BY s.edge_id ORDER BY s.created_at, s.id) AS rn
    FROM single s
    JOIN edges e ON e.id = s.edge_id AND e.project_id = s.project_id AND e.deleted_at IS NULL
    -- An Edge that already has a live workflow (an earlier run of this migration) is never reassigned.
    WHERE NOT EXISTS (
        SELECT 1 FROM workflows x WHERE x.edge_id = s.edge_id AND x.status <> 'archived'
    )
)
UPDATE workflows w
SET edge_id = r.edge_id
FROM ranked r
WHERE w.id = r.id AND r.rn = 1;
