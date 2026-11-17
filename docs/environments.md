# Environment Topology

## Environments

| Concern | Local | Staging | Production |
|---|---|---|---|
| Frontend | developer machine, `:6789` | staging container | production container |
| Browser API | local nginx `/api/ai` | staging HTTPS gateway | `https://tianyan.ai/api/ai` |
| AI Service | local Compose, `:8084` | staging container | internal service behind gateway |
| PostgreSQL | local Compose | isolated staging DB | managed/internal production DB |
| Object storage | local MinIO | staging bucket | production MinIO/S3 bucket |
| Worker | optional/mock | test GPU worker | production GPU workers |
| Edge | optional/test agent | test Jetson | registered production devices |

Exact staging/production hostnames, credentials, and certificates belong in deployment inventory or
a secret manager, not this repository.

Production domains: `tianyan.ai` (AI gateway), `git.digitaltransformation-fa.srt`,
`registry.digitaltransformation-fa.srt`, and `backend.digitaltransformation-fa.srt`
(Threadline HTTPS on gateway `.9`, forwarding to `.11:7310`). Existing names remain accepted; the current frontend
image still uses the old AI API name until its next configured build. See
[service domain migration](../deploy/SERVICE_DOMAIN_MIGRATION.md).

## Network boundaries

- Browser reaches only the HTTPS gateway and browser-facing object URLs.
- Gateway strips `/api/ai/` and forwards the remaining `/v1/...` path to AI Service.
- AI Service reaches PostgreSQL and MinIO over the internal network.
- Worker and Edge initiate outbound requests to AI Service; neither requires a public inbound port.
- RTSP credentials remain on Edge or in an explicitly authorized direct-capture request. They never
  enter frontend source, persisted Workflow JSON, logs, or status APIs.
- `S3_ENDPOINT` is internal. Production `S3_PUBLIC_URL` is `https://ai.dxfa.srt`; the gateway proxies
  only the configured bucket path to MinIO while preserving the signed Host and request URI. It
  cannot contain a path prefix. MinIO remains bound to the platform's private interface, anonymous
  bucket access is disabled, and Worker/Edge trust stores validate the gateway certificate.

## Configuration ownership

| Configuration | Owner | Storage |
|---|---|---|
| Browser API base URL | frontend deployment | public environment variable |
| JWT/service/registration secrets | platform operations | secret manager |
| Database credentials | platform operations | secret manager |
| S3 credentials | platform operations | secret manager |
| Edge API token | individual Edge | root-readable token file |
| Camera URL/credentials | individual Edge or approved secret binding | device secret storage |
| Worker service token | worker deployment | secret manager |

Example `.env` files contain placeholders only. Real `.env` files are ignored and must not be
attached to tickets or release artifacts.

## Local startup

```bash
cd ai-service
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

Then:

```bash
cd frontend
npm ci
npm run dev
```

Worker and Edge connect only when their feature is under test.

## Deployment order

For backward-compatible releases:

1. Back up PostgreSQL and object-storage metadata as required.
2. Apply forward-only migrations.
3. Deploy AI Service and verify `/health` and OpenAPI routes.
4. Deploy workers and Edge Agents requiring the new server contract.
5. Deploy frontend last.
6. Run smoke tests and record component versions.

For a rollback, revert stateless components in reverse order. Database migrations are forward-only:
use the recovery procedure written for that release rather than automatically running down
migrations.

## Production checks

- Gateway certificate is trusted by organization browsers and devices.
- CORS allows only approved frontend origins.
- Database/MinIO are not browser-addressable except intentional presigned/object endpoints.
- Default development secrets are rejected.
- Health checks and logs contain no credentials or payloads.
- Edge/worker versions are visible and compatible with `platform-version.yaml`.
