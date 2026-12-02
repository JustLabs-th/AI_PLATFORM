# TIANYAN Industrial Vision & Edge AI Platform - Workspace Guide

This is the workspace-level guide. It covers what is true across the whole platform and points to
each subsystem's own guide for the details. Read the guide for the subsystem you are working in.

## Documentation Map

| Scope | File | Read it when |
|-------|------|--------------|
| Workspace (this file) | `CLAUDE.md` | Any cross-cutting change; understanding the whole system |
| Planning workflow | `rule.md` | Before every change (how to plan and update `plan.md`) |
| Status & roadmap | `plan.md` | Before starting work; update after verified work |
| Frontend | `frontend-v2/CLAUDE.md` | Working in the production Next.js app (Tailwind/daisyUI) |
| AI Service | `ai-service/CLAUDE.md` | Working in the Go backend / control plane |
| AI Worker | `ai-worker/CLAUDE.md` | Working in the GPU worker |
| Edge Agent | `edge-agent/CLAUDE.md` | Working in the on-device agent/runtime |

Directory-scoped guides take precedence within their own subsystem. This file governs anything
that crosses subsystem boundaries.

## Systems

The platform is four separately deployable systems:

- **`frontend-v2`** — Next.js App Router UI (Tailwind CSS 4 + daisyUI), the production frontend
  since the 2026-09-17 cutover. Authoring, dashboards, and operations. Never runs Python, training,
  inference, or package installation, and never holds Edge/service secrets. The MUI `frontend/` it
  replaced was deleted on 2026-09-30 (still in git history).
- **`ai-service`** — Go backend and workflow control plane. Owns auth, all domain data, immutable
  versioning, dependency resolution, and orchestration of workers and Edges.
- **`ai-worker`** — Stateless, pull-based GPU worker. Claims training/prediction jobs and uploads
  verified artifacts.
- **`edge-agent`** — On-device runtime. One process per Edge; installs locked runtimes, runs
  published Workflows, and delivers Events durably.

## Required Planning Workflow

1. Read `rule.md`.
2. Read `plan.md` and identify the active item that matches the request.
3. Stay within that item's scope unless the user changes direction.
4. After verified work, update `plan.md` in the same change (status, delivered behavior,
   verification, limitations, `Last updated`).

## Product Invariants

These hold across the whole platform:

1. Frontend, backend, worker, and Edge runtime are separate deployable systems.
2. Projects own datasets, labels, models, Workflows, deployments, and Events. The system owns the
   central Edge Registry; admins assign an Edge to at most one project at a time.
3. Workflow drafts are editable; published Workflow versions are immutable.
4. One Edge runs at most one live Workflow (2026-12-02). A Workflow is made for one Edge; while nothing is
   deployed it can be moved to another free Edge or left without one, and only a Workflow with an Edge can
   be deployed. The Edge may hold several deployments of that Workflow's versions. One deployment targets
   exactly one Edge, always the Workflow's own.
5. Backend owns authorization, dependency resolution, versioning, and orchestration.
6. Edge Agent owns local devices, package installation, sandboxed execution, and process lifecycle.
7. Secrets are referenced by binding keys and are never stored in Workflow JSON or frontend code.

## System Boundaries

- The AI backend is reached through the configured gateway. The current environment uses
  `192.168.100.9`; do not remove or replace this address unless explicitly requested.
- Browser requests to the AI backend use the shared authenticated client (`frontend-v2/lib/aiAuth.ts`).
  Do not add Next.js internal API routes for AI-service operations.
- Edge credentials and service tokens must never reach browser code.
- Dependencies point inward within each subsystem (UI → hook → domain → typed API client; handler →
  usecase → repository → domain). The reverse direction is not allowed.

## Cross-Service Contracts

- **Auth:** JWT for users; per-device bearer token for each Edge; shared `SERVICE_TOKEN` for the
  worker. Every protected endpoint authorizes on the backend — UI visibility is not authorization.
- **`EventEnvelope v1`** is the immutable Workflow-Event contract shared verbatim between
  `edge-agent` (`client.go`) and `ai-service` (`domain/event.go`). The server decodes with
  `DisallowUnknownFields`; change both sides together or ingestion breaks.
- **Response envelope:** AI Service returns `{ "data": ... }`; paginated lists return
  `data/total/limit/offset` at the Body root. Frontend API modules own the unwrapping.
- Full contract inventory lives in `plan.md` (Cross-Service Contracts).

## Security Baseline

- Never commit or log passwords, JWTs, refresh/Edge/service tokens, camera credentials, full RTSP
  URLs, or Event payloads.
- Secrets come from environment/vault references only, never source or persisted definitions.
- Parameterized SQL only; encode all URL path and query values.
- Treat backend JSON, workflow definitions, and Event payloads as untrusted input.
- Sandboxed, non-root Workflow execution; no arbitrary shell, package, or Git URLs.

## Verification

Each subsystem defines its own concrete commands (see its guide). In general, for every meaningful
change: build, vet/typecheck, run the relevant tests, exercise the changed flow, and report
pre-existing failures separately from ones you introduce. Do not claim completion when required
checks fail.

## Definition of Done (cross-cutting)

- behavior matches the documented contract across affected subsystems;
- responsibilities are in the correct architectural layer;
- authentication and authorization preserved and enforced on the backend;
- no secrets exposed in source, logs, responses, or persisted definitions;
- required builds, typechecks, and tests pass;
- `plan.md` updated with delivered behavior and known limitations.
