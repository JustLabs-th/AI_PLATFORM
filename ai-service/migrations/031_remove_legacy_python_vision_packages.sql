-- DeepStream owns camera ingest and model inference. These packages belonged
-- to the retired Python vision runtime and must not be offered to Workflow
-- metadata logic. Attached wheel files are removed by ON DELETE CASCADE.
DELETE FROM python_package_registry
WHERE lower(name) IN (
    'contourpy', 'cycler', 'filelock', 'fonttools', 'fsspec', 'kiwisolver',
    'matplotlib', 'mpmath', 'networkx', 'nvidia-ml-py', 'opencv-python',
    'opencv-python-headless', 'polars', 'pyparsing', 'sympy', 'torch',
    'torchvision', 'ultralytics', 'ultralytics-thop'
);
