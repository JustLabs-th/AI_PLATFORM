# AI Worker

Pull-based Python/CUDA compute worker. It has no inbound service port and authenticates to AI
Service with `SERVICE_TOKEN`.

## Requirements

- Linux host recommended
- Docker Engine and Compose v2
- NVIDIA driver and NVIDIA Container Toolkit for GPU jobs
- Python 3.11+ for source-only validation

Hardware setup is documented in [setup.md](setup.md). Worker contracts and job details are in
[python-worker/README.md](python-worker/README.md).

## Configure and run

```bash
cd python-worker
cp .env.example .env
# Replace all placeholders; never commit .env.
docker compose up --build
```

Or from `ai-worker/` with the deployment Compose file:

```bash
docker compose up -d
docker compose logs -f python-worker
```

The worker must reach `{SERVER_BASE_URL}/v1/workers/register`. The backend must be deployed before
a worker that requires a newer worker contract.

## Verify and build

The worker includes CPU-safe unit tests for configuration, transport security, and job lifecycle.
Run them together with syntax compilation and a complete container build:

```bash
python3 -m compileall -q python-worker
cd python-worker && python3 -m unittest discover -s tests -v
docker build -t ai-worker:local python-worker
```

Before production, also run a GPU smoke test:

```bash
docker run --rm --gpus all ai-worker:local \
  python -c "import torch; assert torch.cuda.is_available(); print(torch.cuda.get_device_name(0))"
```

CI performs the CPU-safe source gate and image build. GPU execution is a deployment-host release
gate because hosted CI runners do not provide the target GPU.

## Production baseline

- The Worker image includes the pinned Ultralytics `yolo26n.pt` checkpoint at the path used by
  `train_detect`, so nano training can start without a runtime GitHub download. Production runs
  immutable image `1.10.17-yolo26n-bundled`; local offline model loading and production checkpoint
  discovery passed. A real GPU training job is still the final smoke test.
- Set `WORKER_IMAGE` to an immutable release tag or digest; Compose intentionally has no `latest`
  fallback.
- TLS verification is enabled by default. Mount the organization's CA bundle and set
  `TLS_CA_BUNDLE` for private PKI. `TLS_VERIFY=false` is an explicit development-only escape hatch.
- The container runs as UID/GID `10001`, uses `no-new-privileges`, an init process, named data
  volumes, and a two-minute stop grace period.
- Registration retries through temporary control-plane outages. HTTP calls retry transient
  `429/5xx` responses with bounded exponential jitter and honor numeric `Retry-After` values.
- Deploy updates explicitly (`docker compose pull && docker compose up -d`). The production
  manifest does not mount the Docker socket or run an auto-updater.

Secrets should be supplied by the deployment secret manager. Do not put `SERVICE_TOKEN` in the
Compose file, image, shell history, or committed `.env` files.
