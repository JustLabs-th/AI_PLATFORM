-- 002_pretrained_models.sql
-- Global pre-trained model catalog managed by system admin

CREATE TABLE pretrained_models (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name           VARCHAR NOT NULL,
    description    TEXT NOT NULL DEFAULT '',
    category       VARCHAR NOT NULL DEFAULT 'general', -- 'safety' | 'industrial' | 'detection' | 'general'
    labels         JSONB NOT NULL DEFAULT '[]',        -- ["person", "helmet", ...]
    architecture   VARCHAR NOT NULL DEFAULT 'yolov8n', -- 'yolov8n' | 'yolov8s' | ...
    map50          FLOAT NOT NULL DEFAULT 0,
    map5095        FLOAT NOT NULL DEFAULT 0,
    precision_val  FLOAT NOT NULL DEFAULT 0,
    recall_val     FLOAT NOT NULL DEFAULT 0,
    trained_on     VARCHAR NOT NULL DEFAULT '',        -- dataset description
    img_size       INT NOT NULL DEFAULT 640,
    storage_key    VARCHAR,
    storage_bucket VARCHAR,
    is_active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_by     UUID,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_pretrained_models_category  ON pretrained_models(category);
CREATE INDEX idx_pretrained_models_is_active ON pretrained_models(is_active);
