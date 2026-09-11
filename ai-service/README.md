# AI Service

Go control plane for authentication, projects, datasets, models, Workflows, workers, Edges,
capture, Events, and object-storage coordination.

## Requirements

- Go 1.24.1
- PostgreSQL 15+
- S3-compatible storage (MinIO in local development)
- Docker Engine and Compose v2 for the complete local stack

## Configure

```powershell
Copy-Item .env.example .env
```

Replace every `change-me` value. The API reads individual environment variables; secrets must come
from the deployment environment and must not be committed.

## Run locally

Complete stack, including PostgreSQL, MinIO, and a local `/api/ai` gateway:

```powershell
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

Run only the Go service against already-running dependencies:

```powershell
go mod download
go run ./cmd/api
```

Health: `GET http://localhost:8084/health`. OpenAPI: `GET /openapi.json`.

## Database migrations

Migrations are forward-only files under `migrations/`. Production deployment applies every
unapplied file in lexical order before starting the new API. Back up the database before a
destructive schema transition and document recovery in release notes.

Use the migration command from the same immutable AI Service image that will be deployed. It
records the full filename and SHA-256 in `schema_migrations`, rejects modified applied files, and
serializes concurrent runners with a PostgreSQL advisory lock:

```bash
docker run --rm --env-file /protected/ai-service.env \
  --entrypoint ./migrate <immutable-ai-service-image>
```

For an existing database only, inspect and verify that every current migration is already present,
then initialize the ledger once with `MIGRATION_BASELINE_CONFIRMED=yes` and
`-baseline-through <last-verified-filename>`. Files through that name are recorded without executing
SQL; later files are applied normally. Never baseline a new database or an unverified migration.

The local Compose initialization applies migrations on a fresh volume. Mock data is optional:

```powershell
Get-Content seeds/local_mock_data.sql |
  docker compose -f docker-compose.yml -f docker-compose.local.yml exec -T postgres `
  psql -U jmadmindb -d ai_db
```

## Verify and build

```powershell
go test ./...
go test -race ./...
go vet ./...
go build ./...
docker build -t ai-service:local .
```

## Routing and deployment

Huma and Chi routes include `/v1`. The external gateway strips `/api/ai/` before proxying to this
service. Browser-facing S3 URLs must use a host reachable by browsers; internal uploads use
`S3_ENDPOINT`.

Deploy migrations, then AI Service, then Edge/worker components requiring new contracts, and
frontend last. See [environment topology](../docs/environments.md).
