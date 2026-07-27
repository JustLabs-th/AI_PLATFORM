-- Add device_type to edges
-- device_type: 'computer_runtime' | 'mobile'
ALTER TABLE edges
    ADD COLUMN IF NOT EXISTS device_type VARCHAR(30) NOT NULL DEFAULT 'computer_runtime';

CREATE INDEX IF NOT EXISTS idx_edges_device_type ON edges(device_type);
