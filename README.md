# TIANYAN Industrial Vision & Edge AI Platform

Production-oriented industrial computer-vision platform for managing datasets, training models,
deploying multi-camera AI Workflows to NVIDIA Jetson devices, and turning governed Edge Events into
operational dashboards.

The platform separates the control plane from the real-time media plane. Camera streams stay on the
Edge; the central services manage configuration, models, deployments, Events, evidence, users, and
analytics.

## What the platform provides

- Project-scoped datasets, image labeling, training, model versions, and model verification
- NVIDIA Jetson registration, heartbeat, health telemetry, cameras, and remote deployment status
- DeepStream single-ingest pipelines: one RTSP connection can feed inference, evidence, and preview
- Multi-camera and multi-model Workflows, including primary detection and secondary pose inference
- Python metadata logic with generated code, syntax validation, formatting, and an offline wheel registry
- Governed Event contracts, retention, snapshots, object crops, and short video evidence
- User-configurable Project Dashboards built from retained Event data without exposing SQL
- Live AI Monitor with bounding boxes and configured detection zones
- Internal TLS, container registry, Gitea Actions, offline Jetson installation, and NAS backup tooling

## Architecture

```mermaid
flowchart LR
    Browser[Browser] -->|HTTPS| Gateway[Gateway]
    Gateway --> Frontend[Next.js Frontend]
    Gateway --> API[Go AI Service]
    API --> DB[(PostgreSQL)]
    API --> Objects[(MinIO / NAS)]
    API --> Registry[Python Wheel Registry]
    Worker[GPU AI Worker] -->|Jobs and heartbeat| API
    Worker --> Objects
    Edge[Jetson Edge Agent] -->|Control, Events and health| API
    Edge --> Cameras[RTSP / GigE Cameras]
    Edge --> DS[DeepStream / TensorRT]
    DS --> Logic[Python Metadata Logic]
    DS --> Preview[Live Preview]
    DS --> Evidence[Snapshot / Crop / Video]
```

Real-time camera frames are not proxied through the backend. DeepStream opens each camera once and
branches decoded frames locally. The backend receives compact metadata, Event payloads, evidence,
health, and deployment progress.

## Repository layout

| Directory | Runtime | Responsibility |
|---|---|---|
| [`frontend-v2`](frontend-v2/README.md) | Next.js / TypeScript / Tailwind + daisyUI | Project UI, Workflow editor, monitoring, Event history, Dashboard Builder |
| [`ai-service`](ai-service/README.md) | Go / PostgreSQL / MinIO | Authenticated control plane, contracts, deployments, Events, analytics |
| [`ai-worker`](ai-worker/README.md) | Python / CUDA container | Pull-based training, evaluation, prediction, and model artifacts |
| [`edge-agent`](edge-agent/README.md) | Go / C++ / DeepStream / Python | Camera ingest, TensorRT inference, tracking, metadata logic, evidence, preview |
| [`deploy`](deploy/) | PowerShell / Shell / Compose | Releases, certificates, registry, Gitea, Jetson installer, NAS backup |
| [`docs`](docs/) | Markdown | Environment, compatibility, release, and operational policies |

Components share versioned HTTP and Event contracts, not source packages. They can be built and
released independently while following [`docs/compatibility.md`](docs/compatibility.md).

## Workflow execution model

A vision Workflow uses a hybrid runtime:

1. DeepStream connects to configured cameras and decodes each stream once.
2. TensorRT executes the primary model and optional secondary models.
3. The tracker assigns stable object identities for transitions such as zone entry.
4. Native runtime code emits canonical metadata to `main(event)`.
5. Python logic evaluates business conditions and optionally returns an `EventLog`.
6. The Edge uploads the Event and requested evidence to the control plane.

Example metadata logic:

```python
def main(event):
    if event.class_name != "chemical":
        return None
    if event.transition != "entered":
        return None

    payload = event.to_dict()
    payload["result"] = "NG"
    payload["message"] = "Chemical detected inside the configured zone"

    return EventLog(
        payload=payload,
        evidence=Evidence(
            snapshot=True,
            object_crop=True,
            video_before_sec=5,
            video_after_sec=5,
        ),
    )
```

Camera ingest and model inference do not require OpenCV, Ultralytics, or PyTorch inside the Workflow
Python environment. Additional packages must be approved in the Python Package Registry, have
offline `.whl` files, and be locked into the Workflow runtime. Generated logic never runs
`pip install`.

## Project Dashboards

Users can create multiple dashboards per Project from retained Event data. Available widgets
include KPI, line, bar, pie, Event table, and latest evidence. Queries support governed aggregation,
time buckets, Event/schema selection, Edge/Camera grouping, payload fields, and safe conditions.

Dashboard definitions store layout and query configuration only. The API validates fields,
operators, time range, result limits, and Project authorization; the browser cannot submit raw SQL.
Every widget can drill down to the corresponding Event History view.

## Local development

### Prerequisites

- Git
- Node.js 22+ and npm
- Go versions declared in the component `go.mod` files
- Docker Engine with Compose v2
- Python 3.11+ for AI Worker source checks
- NVIDIA Container Toolkit only when running GPU Worker jobs
- NVIDIA JetPack 6.x and DeepStream 7.1 for the current Jetson runtime

### Configure

Copy example configuration files and replace every placeholder locally:

```powershell
Copy-Item frontend-v2/.env.example frontend-v2/.env.local
Copy-Item ai-service/.env.example ai-service/.env
Copy-Item ai-worker/python-worker/.env.example ai-worker/python-worker/.env
Copy-Item edge-agent/.env.example edge-agent/.env
```

Never commit `.env` files, tokens, passwords, camera credentials, private keys, generated binaries,
or build output.

### Start the API and dependencies

```powershell
Set-Location ai-service
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

The AI Service listens on port `8084`. PostgreSQL and MinIO are provided by the local Compose stack.

### Start the frontend

```powershell
Set-Location frontend-v2
npm ci
npm run dev
```

Open `http://localhost:6789`. AI Worker and Edge Agent are optional for UI/API development and are
started only when their features are under test.

## Verification

Run checks from the repository root:

```powershell
Set-Location frontend-v2
npm ci
npm run build
npx tsc --noEmit
npm run lint
npm test

Set-Location ../ai-service
go test ./...
go vet ./...
go build ./...

Set-Location ../edge-agent
go test ./...
go vet ./...
go build ./...

Set-Location ../ai-worker
python -m compileall -q python-worker
docker build -t ai-worker:test python-worker
```

CI also validates database migrations from an empty PostgreSQL instance and scans committed content
for secrets. See [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Jetson installation

The offline installer bundles Edge Agent, DeepStream runtime sources, TensorRT engine builder,
trusted Root CA, Jetson Stats, and required ARM64 packages:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\install-jetson-edge.ps1
```

The script prompts for the Jetson address and defaults to `192.168.55.1`. Review the device and
JetPack compatibility notes in [`edge-agent/README.md`](edge-agent/README.md) before installation.

## Deployment

Releases use immutable container tags and forward-only database migrations. The required order is:

1. Back up required state and apply database migrations.
2. Deploy AI Service and verify `/health`, authentication rejection, and new routes.
3. Deploy compatible AI Workers and Edge Agents when their contracts changed.
4. Deploy frontend last.
5. Run representative Project, Event, capture, and dashboard smoke tests.

Use [`deploy/config.example.psd1`](deploy/config.example.psd1) as the non-secret inventory template:

```powershell
Copy-Item deploy/config.example.psd1 deploy/config.psd1
powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 `
  -Component all `
  -Version 1.2.3 `
  -Execute
```

`deploy/config.psd1` is ignored by Git. Production credentials belong in a secret manager or on the
target host, never in the deployment inventory committed to this repository.

For rollout and recovery details, read:

- [`docs/environments.md`](docs/environments.md)
- [`docs/compatibility.md`](docs/compatibility.md)
- [`docs/releasing.md`](docs/releasing.md)
- [`manual-install-cert.md`](manual-install-cert.md)
- [`platform-version.yaml`](platform-version.yaml)

## Security principles

- Browser traffic enters through the trusted HTTPS gateway.
- PostgreSQL, MinIO internals, camera networks, Workers, and Edges are not exposed to browsers.
- Edge and Worker connections are outbound and authenticated with scoped credentials.
- RTSP credentials stay on the Edge or in approved secret bindings and are never returned in logs.
- Workflow payloads follow published Event contracts and configured retention policies.
- Dashboard analytics use allowlisted fields/operators and enforce query limits.
- Python packages require explicit approval and verified offline wheels.
- Root CA private keys and environment secrets never belong in Git.

## Release versioning

The authoritative component and contract versions are recorded in
[`platform-version.yaml`](platform-version.yaml). Coordinated releases use annotated tags in the
form `platform-vMAJOR.MINOR.PATCH` and retain image digests, Edge binary checksums, migration notes,
and rollback instructions.
