-- Provenance for dataset images copied from Workflow Event evidence.
-- A separate table (not columns on images): the images queries scan `i.*` into a fixed struct.
-- The unique key makes importing the same event evidence into a dataset idempotent.
CREATE TABLE IF NOT EXISTS image_event_sources (
    image_id      UUID PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,
    dataset_id    UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    event_id      UUID NOT NULL,   -- no FK: the provenance must outlive the purged Event
    evidence_id   UUID NOT NULL,
    event_type    TEXT NOT NULL,
    deployment_id TEXT NOT NULL DEFAULT '',
    edge_key      TEXT NOT NULL DEFAULT '',
    camera_key    TEXT NOT NULL DEFAULT '',
    occurred_at   TIMESTAMPTZ NOT NULL,
    created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT image_event_sources_unique UNIQUE (dataset_id, event_id, evidence_id)
);

CREATE INDEX IF NOT EXISTS idx_image_event_sources_event ON image_event_sources(event_id);
