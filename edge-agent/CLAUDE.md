# Edge Agent - Engineering Guide

## Purpose

`edge-agent` is the on-device runtime and control agent that runs on one Edge device. It
registers with the AI Service, reports heartbeat/cameras, installs locked Python runtimes,
executes published Workflow versions, and delivers Workflow Events reliably.

Stack: Go 1.23 (single `main` package), a small local status web server, and a Python tool
library (`python_tools/`) used by executed Workflows.

A feature is not complete merely because it compiles. Prioritize deterministic behavior,
crash/restart safety, and never leaking secrets or payloads.

## Required Project Files

Before starting implementation:

1. Read the workspace `../CLAUDE.md` and `../rule.md`.
2. Read `../plan.md` for current status and the active work item.
3. Update `../plan.md` after completing verified work.

## Layout

```text
main.go              startup: config, dirs, background goroutines, heartbeat loop
config.go            env-driven Config (getEnv defaults); no secrets in source
client.go            typed HTTP client to AI Service; shared EventEnvelope contract; HTTPError
heartbeat.go         periodic registration/heartbeat, capability + camera reporting
camera.go            local camera resolution / RTSP capture helpers
model_sync.go        model artifact synchronization
runtime_manager.go   isolated venv creation, locked package install, runtime hash/checksum
event_spool.go       durable on-disk Event spool: dispatch, retry/backoff, status
live_preview.go      camera live preview (mid-migration: see "Live preview" below)
state.go             in-memory RuntimeState + StatusSnapshot for the local status API
server.go            local status web server
deepstream-runtime/  native Jetson data plane (C++); owns cameras under single-ingest v2
python_tools/        Python tool library injected into executed Workflows (tools.*)
```

## Live preview (single-ingest v2 implemented; GigE soak pending)

With `SINGLE_INGEST_V2=true`, `live_preview.go` dispatches to `runWebRTCLiveSession`,
which uses the native manager's RTSP or MVS preview methods and relays signalling and
overlay metadata. Preview branches from shared acquisition. The legacy FFmpeg/MJPEG
path still exists when Single-ingest v2 is disabled; it is not the GigE path.

For the native path, the Agent relays signalling and overlay metadata; media goes Edge to
browser directly and must never transit the Agent or the Backend:

| direction | native NDJSON |
|-----------|---------------|
| Agent → runtime (stdin) | `start_preview`, `preview_answer`, `preview_ice`, `stop_preview` |
| runtime → Agent (stdout) | `preview_offer`, `preview_ice`, `preview_state`, `preview_overlay` |

The legacy path requires FFmpeg on the target; source inspection does not establish
whether it is installed. Do not restore a separate camera owner for the native path.
GigE post-fix long-duration stability remains unverified; follow `../docs/SESSION_HANDOFF.md`
for the controlled soak and its prerequisites.

## Core Principles

- **One device, one identity.** The agent authenticates as a single Edge using its per-device API
  token. One Edge may host multiple Workflow deployments.
- **Backend owns desired state.** The agent converges toward what the AI Service reports; it does
  not invent deployments or resolve packages itself.
- **Durability over speed.** Anything that must not be lost across restart/network loss is written
  to disk atomically (temp file + `os.Rename`/`os.replace`, `fsync`) before it is acknowledged.
- **Contracts are shared verbatim.** `EventEnvelope`/`EventSource`/`EventTrace` in `client.go`
  mirror the AI Service `domain/event.go` exactly. The server decodes with
  `DisallowUnknownFields`, so any field drift breaks ingestion — change both sides together.

## Event Delivery (spool)

- Python Workflows call `tools.event.emit(tool_key, payload)`, which writes an
  `{event_id}.event.json` record into the spool directory (`EVENT_SPOOL_DIR`) atomically, guarded
  by a shared quota sidecar (`.event-quota.json` + file lock) so capacity checks stay O(1), not
  O(N) per emit.
- `RunEventDispatcher` (Go) drains the spool: send via the per-device token, delete on ack,
  reschedule with exponential backoff on transient failure.
- **Only HTTP 400 (malformed envelope) is a permanent drop.** 401/403/409/422 and 5xx are transient
  (token rotation, deployment propagation, clock skew) and must stay in the retry path — do not
  widen `permanentEventError`.
- Never write payload content to logs or to a dead-letter file. Delivery health
  (`EventDeliveryStatus`) exposes counts/sizes/timestamps only, never payload.
- Spool files end in `.event.json`; sidecar and temp files must not, so the dispatcher's suffix
  scan ignores them.

## Python Tool Library (`python_tools/`)

- Implements `tools.camera`, `http`, `logs`, `model`, `mqtt`, `database`, `storage`, `timer`,
  `variables`, `zone`, and `event`, plus `configure_workflow()` which binds published node config
  and immutable deployment identity before user code runs.
- Tools degrade gracefully when an optional dependency is missing (import guarded), returning a
  mock/safe default so authoring works without the full runtime installed.
- Event identity comes from `configure_workflow()` context and the published node config, never
  from user-authored envelope fields.

## Security

- Never commit or log the registration secret, per-device API token, or full RTSP URLs.
- Spool and runtime files are created with restrictive permissions (`0700` dirs, `0600` files).
- Do not expose secrets or payloads through the local status API.

## Verification

For every meaningful change:

1. `go build ./...` (and confirm a standalone agent build).
2. `go vet ./...`
3. `go test ./...` (Go spool/runtime tests).
4. Python tools: `cd python_tools && python3 -m pytest -q`.
5. When touching delivery/spool, exercise the retry, backoff, ack, and overflow paths.

## Definition of Done

- deterministic behavior across restart and network loss;
- durable writes are atomic and acknowledged only after they are safe;
- shared contracts changed on both Edge and AI Service together;
- no secrets or payloads in logs, dead letters, or the status API;
- `go build`, `go vet`, `go test ./...`, and Python tool tests pass;
- `../plan.md` updated with delivered behavior and known limitations.
