-- Fix missing columns that exist in domain structs but were omitted from 001_init.sql

-- projects: add department column (used in access control filter)
ALTER TABLE projects ADD COLUMN IF NOT EXISTS department VARCHAR NOT NULL DEFAULT '';

-- edges: add deleted_at column (used for soft-delete queries)
ALTER TABLE edges ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- edges: add device_type column (used in insert and domain struct)
ALTER TABLE edges ADD COLUMN IF NOT EXISTS device_type VARCHAR NOT NULL DEFAULT 'computer_runtime';

-- cameras: add name and protocol columns (used in camera insert)
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS name VARCHAR NOT NULL DEFAULT '';
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS protocol VARCHAR NOT NULL DEFAULT 'rtsp';
