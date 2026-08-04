CREATE TABLE IF NOT EXISTS event_evidence (
    id UUID PRIMARY KEY,
    event_id UUID NOT NULL REFERENCES workflow_events(event_id) ON DELETE CASCADE,
    kind VARCHAR(32) NOT NULL CHECK (kind IN ('snapshot','object_crop','video')),
    status VARCHAR(16) NOT NULL DEFAULT 'ready' CHECK (status IN ('processing','ready','failed')),
    storage_key TEXT NOT NULL,
    content_type VARCHAR(128) NOT NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(event_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_event_evidence_event ON event_evidence(event_id);
