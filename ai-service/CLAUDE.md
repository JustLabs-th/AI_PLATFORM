# AI Service - Engineering Guide

## Purpose

`ai-service` is the backend API and workflow control plane for the PMIS SMART AI platform.
It owns authentication, authorization, all domain data, immutable versioning, dependency
resolution, and orchestration of the AI Worker and Edge Agents.

Stack: Go 1.24, `chi` router, `huma/v2` (OpenAPI + typed handlers), `sqlx` over PostgreSQL,
JWT auth, S3/MinIO for artifacts.

A feature is not complete merely because it compiles. Prioritize clean architecture, explicit
boundaries, and maintainability.

## Required Project Files

Before starting implementation:

1. Read the workspace `../CLAUDE.md` and `../rule.md`.
2. Read `../plan.md` for current status and the active work item.
3. Update `../plan.md` after completing verified work.

## Clean Architecture

Dependencies point inward. The reverse direction is not allowed.

```text
cmd/api/main.go            wiring: config, db, repositories, usecases, handlers, router
  -> internal/handler/http  HTTP/OpenAPI layer (DTOs, auth extraction, status codes)
      -> internal/usecase   business rules, validation, orchestration
          -> internal/repository  data access (interfaces + postgres_*.go)
              -> internal/domain   entities, contracts, constants (no imports of the above)
```

Rules:

- Handlers own request/response DTOs, auth extraction, HTTP status mapping, and envelope shape.
  They must not contain business rules or raw SQL.
- Usecases own validation, invariants, and orchestration. They depend on repository
  **interfaces**, never on concrete `postgres_*` types, and never import `net/http` or `huma`.
- Repositories own SQL. Every repository method is declared in `internal/repository/interfaces.go`
  and implemented in a `postgres_*.go` file.
- `internal/domain` holds entities and cross-service contracts only. It must not import other
  internal packages.
- Define each domain type once. Keep DB tags (`db:"..."`) and JSON tags (`json:"..."`) explicit;
  use `json:"-"` for secret-bearing fields (token hashes, credentials).

## Routing (huma + chi)

- Public/OpenAPI routes are registered with `huma.Register(api, huma.Operation{...}, handler)`
  using **fully-qualified paths that include the `/v1` prefix** (e.g. `/v1/projects/{project_key}/events`).
  The huma config has no base-path prefix, so do not rely on one.
- Raw `chi` routes (`router.Post(...)`) are used for endpoints that need manual body control,
  e.g. Edge ingestion (`POST /v1/edge/events`) with `http.MaxBytesReader` and
  `json.Decoder.DisallowUnknownFields()`.
- Frontend clients call paths without `/v1`; `aiFetch` adds the gateway prefix. Keep new routes
  consistent with existing handlers rather than inventing a new prefixing scheme.
- Standard success envelope is `{ "data": ... }`. List endpoints that also return pagination
  return the fields at the Body root (`data`, `total`, `limit`, `offset`) — the frontend unwraps
  these two shapes differently, so be deliberate about which you emit.

## Authorization

- Every protected endpoint must authorize on the backend; menu visibility on the frontend is not
  authorization.
- Extract identity with `middleware.ClaimsFrom(ctx)`; build a `projectuc.Caller{UserID, IsAdmin}`
  and authorize through the project usecase (`GetByKey`, `Authorize`) before touching resources.
- Edge-authenticated endpoints validate the per-device bearer token via the edge usecase
  (`ValidateToken`) and must additionally verify that the resource (deployment, event) belongs to
  the authenticated Edge and its project.

## Data, Migrations, and Versioning

- Migrations are forward-only SQL files in `migrations/NNN_name.sql`, applied in numeric order.
  Use `IF NOT EXISTS` / `IF EXISTS` guards and add covering indexes with the table.
- Encode invariants as `CHECK` constraints and foreign keys with explicit `ON DELETE` behavior.
- Workflow drafts are mutable with optimistic locking on `updated_at`; published versions are
  immutable. Never mutate a published version or its runtime lock.
- Treat all inbound JSON (workflow definitions, event payloads) as untrusted. Validate and
  normalize before persistence.

## Workflow & Event Contracts

- The static Tool Registry (`toolRegistry` in `handler/http/workflow_handler.go`) is the source of
  tool manifests (config schema, callable functions, runtime package constraints). Add new tools
  there, and validate tool-specific config in `validateWorkflowGraph` / dedicated
  `validate*ToolConfig` helpers.
- `EventEnvelope v1` (`domain/event.go`) is an immutable cross-service contract shared verbatim
  with the Edge Agent. Do not change field names or semantics without versioning.
- Event ingestion is at-least-once and idempotent by `event_id` (`ON CONFLICT (event_id) DO NOTHING`
  + identity re-check). Persistence mode (`none` / `full_payload`) is decided by the published
  Workflow contract, never by the Edge request.
- Camera/RTSP and other credentials must never be persisted in plaintext. `validateDraftSecrets`
  rejects embedded plaintext RTSP credentials at draft save; keep this enforcement server-side.

## Security

- Never log tokens, JWTs, Edge/service tokens, full RTSP URLs, or event payloads.
- Never commit secrets. Read config from environment (`getEnv`), not source.
- Use parameterized queries only. Encode path and query parameters.
- Return `json:"-"` for secret-bearing struct fields so they never serialize to clients.

## Verification

For every meaningful change:

1. `go build ./...`
2. `go vet ./...`
3. `go test ./...` (usecase and handler tests; add table tests for new authorization paths).
4. When adding a migration, apply it locally and confirm the service starts healthy and registers
   its OpenAPI routes.
5. Report pre-existing failures separately from ones your change introduces.

Local stack:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up
# seed: seeds/local_mock_data.sql (auto-loaded on a fresh postgres volume)
```

## Definition of Done

- behavior matches the documented contract and the frontend/Edge expectations;
- responsibilities sit in the correct layer (handler / usecase / repository / domain);
- authorization enforced and tested for admin, member, and unauthorized callers;
- migrations safe and indexed; invariants encoded as constraints;
- no secrets in source, logs, or responses;
- `go build`, `go vet`, and `go test ./...` pass;
- `../plan.md` updated with delivered behavior and known limitations.
