-- Allow capture_requests to serve backend-direct (no Edge, no pre-registered
-- camera) captures alongside the existing edge-relayed ones. The caller
-- supplies a raw rtsp_url per request (never persisted here — it may embed
-- credentials and is only held in memory for the duration of the capture).

ALTER TABLE capture_requests
    ALTER COLUMN edge_id DROP NOT NULL,
    ALTER COLUMN camera_id DROP NOT NULL;

ALTER TABLE capture_requests
    ADD COLUMN IF NOT EXISTS camera_source VARCHAR(10) NOT NULL DEFAULT 'edge'
        CHECK (camera_source IN ('edge', 'direct'));

ALTER TABLE capture_requests
    DROP CONSTRAINT IF EXISTS capture_requests_source_check;

ALTER TABLE capture_requests
    ADD CONSTRAINT capture_requests_source_check CHECK (
        (camera_source = 'edge' AND edge_id IS NOT NULL AND camera_id IS NOT NULL) OR
        (camera_source = 'direct' AND edge_id IS NULL AND camera_id IS NULL)
    );
