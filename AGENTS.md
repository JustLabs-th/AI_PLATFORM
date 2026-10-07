# AGENTS.md

## Project purpose

TIANYAN Industrial Vision & Edge AI Platform, by piepie, is an internal industrial computer-vision
platform. It manages projects, datasets, labeling, model training/import, workflow authoring,
deployment to Edge devices, live monitoring, Events, evidence, and dashboards. Camera media stays
on the Edge; the central control plane handles configuration and retained data.

## Read before changing code

1. Read this file.
2. Read `PROJECT_STATUS.md` before significant work.
3. Read `ARCHITECTURE.md` and the relevant ADR before changing an interface or boundary.
4. Read the subsystem guide (`frontend-v2/CLAUDE.md`, `ai-service/CLAUDE.md`,
   `ai-worker/CLAUDE.md`, or `edge-agent/CLAUDE.md`).
5. Check the implementation and tests before assuming a feature is absent. If documentation and
   code disagree, investigate and correct the documentation.

`plan.md` is detailed historical planning, not the concise current-state authority. Use
`PROJECT_STATUS.md` and the implementation for current state.

## Stack and repository structure

- `frontend-v2/`: Next.js 16, React 19, TypeScript, Tailwind CSS 4 + daisyUI, React Flow; the
  production UI. (The MUI `frontend/` was deleted on 2026-09-30.)
- `ai-service/`: Go 1.24 control-plane API using Chi/Huma, PostgreSQL, and S3-compatible storage.
- `ai-worker/`: Python/CUDA pull worker for training, verification, prediction, and model artifacts.
- `edge-agent/`: Go device agent plus native C++/GStreamer/DeepStream/TensorRT runtime; optional
  Hikrobot MVS SDK integration.
- `deploy/`: Compose files, gateway configuration, certificates, installers, releases, and backup.
- `docs/`: operational documentation, audits, and architectural decisions.

The four runtime components are independently deployable. They communicate through versioned HTTP,
NDJSON, Event, and media/signalling contracts; do not import another component's internals.

## Common commands

Run from the named component directory.

```powershell
# Frontend (frontend-v2)
npm ci
npm run build        # first: generates .next/types that tsc needs
npx tsc --noEmit
npm run lint
npm test
npm run dev

# AI Service
go test -race ./...
go vet ./...
go build ./...
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build

# Edge Agent (Go portion; native runtime requires a compatible Jetson)
go test -race ./...
go vet ./...
go build ./...
$env:CGO_ENABLED='0'; $env:GOOS='linux'; $env:GOARCH='arm64'; go build -trimpath -o edge-agent-linux-arm64 .

# AI Worker, from repository root
python -m compileall -q ai-worker/python-worker
python -m pytest -q ai-worker/python-worker/tests
docker build -t ai-worker:test ai-worker/python-worker
```

Build the native runtime on JetPack 6.x / DeepStream 7.1 hardware:

```bash
cmake -S edge-agent/deepstream-runtime -B /tmp/ai-runtime-build
cmake --build /tmp/ai-runtime-build -j
```

Use the scripts under `edge-agent/deepstream-runtime/tools/` for runtime-specific smoke and soak
tests. CI in `.github/workflows/ci.yml` is the baseline for portable checks.

## Development conventions

- Keep changes scoped; do not perform unrelated refactors.
- Follow existing naming and layering. Frontend calls AI Service through `frontend-v2/lib/aiAuth.ts`
  and typed API modules. Backend dependencies flow handler -> use case -> repository -> domain.
- Prefer extending existing components and contracts over creating parallel implementations.
- Add or update tests for behavior changes where practical. Report skipped or failed validation.
- Published workflow versions are immutable; drafts are editable.
- Generated Workflow Python handles metadata only. Capture, decode, inference, and continuous frame
  loops belong to the native/agent runtime.
- Keep camera-specific ownership on the Edge. Do not route real-time camera frames through the
  control plane.

## Architectural and compatibility constraints

- Preserve the four deployable-system boundary and outbound pull model documented in `docs/adr/`.
- `EventEnvelope v1` is strict and shared by `edge-agent/client.go` and
  `ai-service/internal/domain/event.go`; change producer and consumer together.
- Preserve compatibility with the previous and current minor contract versions unless a task
  explicitly authorizes a breaking change.
- Deploy contract providers before consumers. The normal order is migrations, AI Service,
  compatible Worker/Edge, then frontend.
- The central Edge Registry is system-admin owned. Project users monitor assigned Edges but do not
  register, rotate, delete, or reassign hardware.
- A physical camera has one acquisition owner on an Edge. Preview, inference, and evidence must
  branch from the shared ingest rather than opening competing camera handles.
- GigE/MVS support must remain optional at compile time (`HAVE_MVS`); machines without the vendor
  SDK must still build the portable targets.

## Security constraints

- Never commit or log passwords, JWTs, refresh/device/service tokens, private keys, camera
  credentials, full RTSP URLs, presigned URLs, or sensitive Event payloads.
- Enforce authorization in AI Service; hiding UI controls is not authorization.
- Browser, Worker, and Edge credentials are separate. Edge and Worker connections are outbound.
- RTSP targets must pass the existing SSRF allowlist. Pass sensitive URIs via stdin or protected
  configuration, never process arguments or logs.
- Use parameterized SQL and encode URL path/query values. Treat definitions and payloads as
  untrusted input.
- Workflow dependencies must come from the approved offline wheel registry and hash-locked runtime;
  generated code must not install packages or invoke arbitrary shell commands.

## Deployment constraints

- Use immutable image tags and forward-only migrations. Back up data before schema changes.
- Do not execute production deployment, migration, registry push, or remote service restart unless
  the user explicitly requests it.
- Native DeepStream changes must be built and tested on a compatible Jetson; a Windows/portable Go
  build does not validate CUDA, TensorRT, GStreamer, MVS, or runtime behaviour.
- Keep `platform-version.yaml`, source version constants, artifact tags/checksums, and release notes
  synchronized before declaring a release.
- Do not casually edit generated/build/vendor/state paths: `.next/`, `node_modules/`, `.tmp/`,
  `edge-agent/.tmp/`, local `.env*`, certificates/private keys, model binaries, or Jetson-installed
  paths. Do not rewrite applied migrations; add a new forward migration.

## Definition of Done

- Requested behavior and affected cross-service contracts agree.
- Authorization, secret handling, compatibility, and ownership boundaries are preserved.
- Relevant tests, lint/type-check, and builds pass, or failures are explicitly reported.
- Hardware-dependent changes have hardware verification, or are marked unverified.
- `ARCHITECTURE.md`, ADRs, API/runbooks, and `PROJECT_STATUS.md` are updated when their facts change.
- `plan.md` is updated when the change advances an existing tracked plan.
- Before the final response for any code/config/infra change under `E:\Projects`, append the required
  worklog entry with `E:\Projects\weeklyrecord\wr.py`; never call the ProjectAdmin API directly.
- No unfinished work is described as complete.
