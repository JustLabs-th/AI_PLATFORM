-- 026 — Remove the placeholder/mockup packages seeded by migration 018.
-- Admins manage their own real package list from here on; this only removes
-- exactly the names that migration 018 inserted, so any real package an
-- admin has since added or edited under a different name is untouched.
-- (Tool-declared runtime packages, e.g. Camera's opencv-python-headless or
-- Model's ultralytics, resolve independently of this table — removing these
-- rows does not affect real Workflow package resolution, only the admin
-- allowlist UI/warning for user-added extra packages.)

DELETE FROM python_package_registry WHERE name IN (
    'numpy', 'scipy', 'pandas', 'matplotlib',
    'opencv-python', 'opencv-python-headless', 'Pillow', 'ultralytics',
    'torch', 'torchvision', 'scikit-learn', 'paho-mqtt',
    'requests', 'httpx', 'aiohttp', 'urllib3',
    'psycopg2-binary', 'psycopg2', 'sqlalchemy',
    'boto3', 'botocore', 'shapely', 'pyserial',
    'pydantic', 'python-dateutil', 'pytz', 'tqdm',
    'PyYAML', 'toml', 'python-dotenv'
);
