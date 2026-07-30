# TIANYAN Frontend

Next.js 16 / React 19 browser application. It calls AI Service through the configured HTTPS
gateway and never stores Edge, worker, database, object-storage, or camera credentials.

## Requirements

- Node.js 20
- npm 10
- A reachable AI Service gateway

## Configure

```powershell
Copy-Item .env.example .env.local
```

Set `NEXT_PUBLIC_AI_API_BASE_URL` to the browser-facing gateway prefix. Local development through
the supplied proxy uses `http://localhost:8080/api/ai`; the current internal production gateway is
`https://192.168.89.15/api/ai`.

## Develop

```powershell
npm ci
npm run dev
```

Open `http://localhost:6789`. `npm run dev:next` runs the Next.js server without the custom server
when Socket.IO features are not needed.

## Verify and build

```powershell
npm run typecheck
npm run lint
npm run build
npm start
```

The production server binds to `HOSTNAME` and `PORT` (defaults: `0.0.0.0:6789` in the custom
server). Do not add Next.js API routes to proxy AI Service features; use `lib/aiAuth.ts` and a typed
domain API module.

## Common failures

- `Failed to fetch`: verify gateway reachability, certificate trust, CORS, and the configured base
  URL.
- `401`: sign in again or inspect access/refresh-token handling.
- `404` on a camera ID: reload the active Edge camera list; soft-deleted camera UUIDs are invalid.
- `npm ci` proxy failure: configure the organization npm/HTTPS proxy. Do not commit proxy
  credentials or bypass package lifecycle scripts in CI.

See the root [environment topology](../docs/environments.md) and
[compatibility policy](../docs/compatibility.md).
