-- =============================================================
-- ai_db — initial schema
-- Merged from: project_db, media_db, model_db
-- =============================================================

-- =============================================================
-- PROJECTS
-- =============================================================

CREATE TABLE projects (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_key VARCHAR NOT NULL UNIQUE,
    name        VARCHAR NOT NULL,
    description TEXT,
    status      VARCHAR(20) NOT NULL DEFAULT 'pending', -- 'pending' | 'active' | 'rejected'
    created_by  UUID NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at  TIMESTAMPTZ
);
CREATE INDEX idx_projects_status     ON projects(status);
CREATE INDEX idx_projects_created_by ON projects(created_by);

CREATE TABLE project_members (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL,
    role       VARCHAR(20) NOT NULL, -- 'owner' | 'admin' | 'member' | 'viewer'
    invited_by UUID,
    joined_at  TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, user_id)
);
CREATE INDEX idx_project_members_project_id ON project_members(project_id);
CREATE INDEX idx_project_members_user_id    ON project_members(user_id);

-- =============================================================
-- EDGE NODES & CAMERAS
-- =============================================================

CREATE TABLE edges (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id          UUID NOT NULL REFERENCES projects(id),
    edge_key            VARCHAR NOT NULL UNIQUE,
    name                VARCHAR NOT NULL,
    api_token_hash      VARCHAR NOT NULL UNIQUE,
    platform            VARCHAR,
    app_version         VARCHAR,
    last_heartbeat_at   TIMESTAMPTZ,
    last_heartbeat_ip   VARCHAR,
    last_heartbeat_meta JSONB,
    status              VARCHAR(20) NOT NULL DEFAULT 'offline', -- 'online' | 'offline'
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_edges_project_id ON edges(project_id);
CREATE INDEX idx_edges_status     ON edges(status);

CREATE TABLE cameras (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    edge_id            UUID NOT NULL REFERENCES edges(id) ON DELETE CASCADE,
    camera_key         VARCHAR NOT NULL,
    rtsp_url           VARCHAR NOT NULL,
    enabled            BOOLEAN NOT NULL DEFAULT TRUE,
    status             VARCHAR(20),
    last_seen_at       TIMESTAMPTZ,
    last_verified_at   TIMESTAMPTZ,
    last_verify_reason VARCHAR,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_cameras_edge_id ON cameras(edge_id);

-- =============================================================
-- WORKFLOWS
-- =============================================================

CREATE TABLE workflows (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id        UUID NOT NULL REFERENCES projects(id),
    edge_id           UUID REFERENCES edges(id),
    name              VARCHAR NOT NULL,
    description       TEXT,
    status            VARCHAR(20) NOT NULL DEFAULT 'draft', -- 'draft' | 'published' | 'archived'
    graph_json        JSONB,
    active_version_id UUID,
    created_by        UUID NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_workflows_project_id ON workflows(project_id);
CREATE INDEX idx_workflows_status     ON workflows(status);

CREATE TABLE workflow_versions (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workflow_id              UUID NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    version                  INT NOT NULL,
    graph_json               JSONB NOT NULL,
    compiled_config_json     JSONB NOT NULL,
    config_hash              VARCHAR NOT NULL,
    published_by             UUID NOT NULL,
    published_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    rollback_from_version_id UUID,
    UNIQUE (workflow_id, version)
);
CREATE INDEX idx_workflow_versions_workflow_id ON workflow_versions(workflow_id);

-- =============================================================
-- SITE MAPS
-- =============================================================

CREATE TABLE site_maps (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name          VARCHAR NOT NULL,
    storage_key   VARCHAR NOT NULL,
    content_type  VARCHAR,
    original_name VARCHAR,
    size_bytes    BIGINT,
    is_active     BOOLEAN NOT NULL DEFAULT FALSE,
    created_by    UUID NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE site_map_pins (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_map_id UUID NOT NULL REFERENCES site_maps(id) ON DELETE CASCADE,
    edge_id     UUID NOT NULL REFERENCES edges(id),
    x           DOUBLE PRECISION NOT NULL,
    y           DOUBLE PRECISION NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================
-- DATASETS, IMAGES, LABELS, ANNOTATIONS
-- =============================================================

CREATE TABLE datasets (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name        VARCHAR NOT NULL,
    description TEXT,
    created_by  UUID,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_datasets_project_id ON datasets(project_id);

CREATE TABLE labels (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name       VARCHAR NOT NULL,
    color      VARCHAR,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, name)
);
CREATE INDEX idx_labels_project_id ON labels(project_id);

CREATE TABLE images (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id     UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    storage_key    VARCHAR NOT NULL,
    storage_bucket VARCHAR NOT NULL DEFAULT 'media-bucket',
    filename       VARCHAR,
    content_type   VARCHAR,
    width          INT,
    height         INT,
    size_bytes     BIGINT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_images_dataset_id ON images(dataset_id);

CREATE TABLE annotations (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    image_id   UUID NOT NULL REFERENCES images(id) ON DELETE CASCADE,
    label_id   UUID REFERENCES labels(id),
    bbox       JSONB,
    polygon    JSONB,
    confidence FLOAT,
    source     VARCHAR, -- 'manual' | 'model'
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_annotations_image_id  ON annotations(image_id);
CREATE INDEX idx_annotations_label_id  ON annotations(label_id);

-- =============================================================
-- TRAINING WORKERS, JOBS, MODEL VERSIONS
-- =============================================================

CREATE TABLE workers (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    worker_key     VARCHAR NOT NULL UNIQUE,
    worker_type    VARCHAR NOT NULL, -- 'training' | 'export' | 'verify'
    status         VARCHAR(20) NOT NULL DEFAULT 'idle', -- 'idle' | 'busy' | 'offline'
    last_heartbeat TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE training_jobs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id   UUID NOT NULL REFERENCES projects(id),
    dataset_id   UUID NOT NULL REFERENCES datasets(id),
    worker_id    UUID REFERENCES workers(id),
    job_type     VARCHAR NOT NULL, -- 'train_detect' | 'export_onnx' | 'train_verify'
    status       VARCHAR(20) NOT NULL DEFAULT 'queued', -- 'queued' | 'running' | 'completed' | 'failed'
    progress     INT NOT NULL DEFAULT 0,
    payload      JSONB,
    result       JSONB,
    error        TEXT,
    created_by   UUID,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at   TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);
CREATE INDEX idx_training_jobs_status     ON training_jobs(status);
CREATE INDEX idx_training_jobs_project_id ON training_jobs(project_id);
CREATE INDEX idx_training_jobs_worker_id  ON training_jobs(worker_id);

CREATE TABLE model_versions (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id         UUID REFERENCES training_jobs(id),
    project_id     UUID NOT NULL REFERENCES projects(id),
    version_num    INT NOT NULL,
    name           VARCHAR,
    storage_key    VARCHAR,
    storage_bucket VARCHAR,
    onnx_key       VARCHAR,
    metrics        JSONB,
    is_pretrained  BOOLEAN NOT NULL DEFAULT FALSE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_model_versions_project_id ON model_versions(project_id);
CREATE INDEX idx_model_versions_job_id     ON model_versions(job_id);

-- =============================================================
-- AUDIT LOG
-- =============================================================

CREATE TABLE audit_logs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL,
    actor_id    UUID NOT NULL,
    action      VARCHAR NOT NULL,
    target_type VARCHAR,
    target_id   UUID,
    before_json JSONB,
    after_json  JSONB,
    reason      TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_logs_project_id ON audit_logs(project_id);
CREATE INDEX idx_audit_logs_created_at ON audit_logs(created_at);
CREATE INDEX idx_audit_logs_action     ON audit_logs(action);
