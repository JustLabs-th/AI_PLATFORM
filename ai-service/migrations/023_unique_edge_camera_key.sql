-- Heartbeats identify a camera by its stable (edge_id, camera_key). Older
-- schemas did not enforce that identity, so repeated/concurrent heartbeats
-- could create duplicate active rows. Preserve the newest row and soft-delete
-- older duplicates before adding the invariant.
WITH ranked AS (
    SELECT id,
           ROW_NUMBER() OVER (
               PARTITION BY edge_id, camera_key
               ORDER BY updated_at DESC, created_at DESC, id DESC
           ) AS row_num
    FROM cameras
    WHERE deleted_at IS NULL
)
UPDATE cameras
SET deleted_at = NOW(),
    updated_at = NOW()
WHERE id IN (SELECT id FROM ranked WHERE row_num > 1);

CREATE UNIQUE INDEX IF NOT EXISTS cameras_edge_camera_key_active_uq
    ON cameras (edge_id, camera_key)
    WHERE deleted_at IS NULL;
