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

The repository currently has no isolated unit-test suite; the required source gate is syntax
compilation plus a complete container build:

```bash
python3 -m compileall -q python-worker
docker build -t ai-worker:local python-worker
```

Before production, also run a GPU smoke test:

```bash
docker run --rm --gpus all ai-worker:local \
  python -c "import torch; assert torch.cuda.is_available(); print(torch.cuda.get_device_name(0))"
```

CI performs the CPU-safe source gate and image build. GPU execution is a deployment-host release
gate because hosted CI runners do not provide the target GPU.
