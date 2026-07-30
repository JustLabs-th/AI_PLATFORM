# TIANYAN Industrial Vision & Edge AI Platform

Workspace for four independently deployable systems:

| Directory | Runtime | Responsibility |
|---|---|---|
| `frontend` | Next.js / Node.js | Browser UI |
| `ai-service` | Go | Authenticated control plane and API |
| `ai-worker` | Python / CUDA container | Pull-based training and prediction |
| `edge-agent` | Go / Python / FFmpeg | On-device camera and Workflow runtime |

```text
Browser -> HTTPS gateway (/api/ai) -> ai-service -> PostgreSQL / MinIO
                                      ^     ^
                                      |     |
                              ai-worker     edge-agent
                              outbound      outbound
```

The systems share HTTP contracts, not source packages. Each can be built and released separately.
See [environment topology](docs/environments.md), [compatibility policy](docs/compatibility.md),
and the current [release manifest](platform-version.yaml).

## Prerequisites

- Git
- Node.js 20 and npm 10
- Go versions declared in each `go.mod`
- Docker Engine with Compose v2
- Python 3.11+ for worker source checks
- NVIDIA Container Toolkit only when running GPU worker jobs
- FFmpeg on an Edge that uses cameras

## First local run

1. Copy the example environment files and replace every placeholder:

   ```powershell
   Copy-Item frontend/.env.example frontend/.env.local
   Copy-Item ai-service/.env.example ai-service/.env
   Copy-Item ai-worker/python-worker/.env.example ai-worker/python-worker/.env
   Copy-Item edge-agent/.env.example edge-agent/.env
   ```

2. Start AI Service dependencies and API:

   ```powershell
   Set-Location ai-service
   docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
   ```

3. Start the frontend in another terminal:

   ```powershell
   Set-Location frontend
   npm ci
   npm run dev
   ```

4. Open `http://localhost:6789`. The local gateway is documented in
   [ai-service/deploy/nginx.local.conf](ai-service/deploy/nginx.local.conf).

Worker and Edge are optional for UI/API development. Their runbooks explain registration and
device-specific prerequisites:

- [Frontend](frontend/README.md)
- [AI Service](ai-service/README.md)
- [AI Worker](ai-worker/README.md)
- [Edge Agent](edge-agent/README.md)

## Verification

Run from each directory:

```text
frontend:   npm ci && npm run typecheck && npm run build
ai-service: go test ./... && go vet ./... && go build ./...
ai-worker:  python -m compileall -q python-worker && docker build python-worker
edge-agent: go test ./... && go vet ./... && go build ./...
```

Pull requests run equivalent checks in `.github/workflows/ci.yml`, plus migration validation and
secret scanning.

## Release

1. Update component versions and contract versions in `platform-version.yaml`.
2. Run all required CI checks.
3. Build immutable images/binaries using the versions in the manifest.
4. Apply forward-only database migrations.
5. Deploy in the order documented in `docs/environments.md`.
6. Create a `platform-vX.Y.Z` Git tag and attach release/rollback notes.

Never commit `.env` files, tokens, passwords, camera credentials, generated artifacts, or build
output.
