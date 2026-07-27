-- 018 — Python package registry + settings (replaces hardcoded allowlist)

CREATE TABLE IF NOT EXISTS python_package_registry (
    name               TEXT        PRIMARY KEY,
    display_name       TEXT        NOT NULL,
    description        TEXT        NOT NULL DEFAULT '',
    allowed            BOOLEAN     NOT NULL DEFAULT true,
    version_constraint TEXT        NOT NULL DEFAULT '',
    added_by           TEXT        NOT NULL DEFAULT 'system',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS python_package_settings (
    key        TEXT        PRIMARY KEY,
    value      TEXT        NOT NULL,
    updated_by TEXT        NOT NULL DEFAULT 'system',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed from built-in allowlist (canonical names, de-duped)
INSERT INTO python_package_registry (name, display_name, description) VALUES
    ('numpy',                   'numpy',                   'Numerical computing'),
    ('scipy',                   'scipy',                   'Scientific computing'),
    ('pandas',                  'pandas',                  'Data analysis'),
    ('matplotlib',              'matplotlib',              'Plotting'),
    ('opencv-python',           'opencv-python',           'Computer vision (with GUI)'),
    ('opencv-python-headless',  'opencv-python-headless',  'Computer vision (no GUI)'),
    ('Pillow',                  'Pillow',                  'Image processing'),
    ('ultralytics',             'ultralytics',             'YOLOv8 object detection'),
    ('torch',                   'torch',                   'PyTorch deep learning'),
    ('torchvision',             'torchvision',             'PyTorch vision utils'),
    ('scikit-learn',            'scikit-learn',            'Machine learning'),
    ('paho-mqtt',               'paho-mqtt',               'MQTT client'),
    ('requests',                'requests',                'HTTP client'),
    ('httpx',                   'httpx',                   'Async HTTP client'),
    ('aiohttp',                 'aiohttp',                 'Async HTTP framework'),
    ('urllib3',                 'urllib3',                 'HTTP library'),
    ('psycopg2-binary',         'psycopg2-binary',         'PostgreSQL adapter (precompiled)'),
    ('psycopg2',                'psycopg2',                'PostgreSQL adapter'),
    ('sqlalchemy',              'SQLAlchemy',              'SQL toolkit and ORM'),
    ('boto3',                   'boto3',                   'AWS SDK'),
    ('botocore',                'botocore',                'AWS SDK core'),
    ('shapely',                 'shapely',                 'Geometric operations'),
    ('pyserial',                'pyserial',                'Serial port access'),
    ('pydantic',                'pydantic',                'Data validation'),
    ('python-dateutil',         'python-dateutil',         'Date utilities'),
    ('pytz',                    'pytz',                    'Timezone definitions'),
    ('tqdm',                    'tqdm',                    'Progress bars'),
    ('PyYAML',                  'PyYAML',                  'YAML parser'),
    ('toml',                    'toml',                    'TOML parser'),
    ('python-dotenv',           'python-dotenv',           'Load .env files')
ON CONFLICT (name) DO NOTHING;

-- Default settings
INSERT INTO python_package_settings (key, value) VALUES
    ('max_packages_per_workflow', '20'),
    ('allow_unlisted', 'false')
ON CONFLICT (key) DO NOTHING;
