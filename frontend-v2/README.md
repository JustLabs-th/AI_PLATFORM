# TIANYAN Frontend (`frontend-v2`)

The production web UI of the TIANYAN Industrial Vision & Edge AI Platform: projects, datasets,
labeling, models, Workflow editor and deployment, Event history, dashboards, and admin screens.
Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, daisyUI 5. Engineering rules are in
[`CLAUDE.md`](CLAUDE.md).

## Develop

```bash
cp .env.example .env.local   # set NEXT_PUBLIC_AI_API_BASE_URL
npm ci
npm run dev                  # http://localhost:3000
```

## Verify

```bash
npm run build                # first: generates .next/types that tsc needs
npx tsc --noEmit
npm run lint
npm test                     # lib/**/*.test.ts with the Node test runner (tsx)
```

## Deploy

Production runs as container `ai-frontend-v2` on `192.168.100.6:3002`, behind the gateway's
`upstream frontend`. Use `deploy/deploy.ps1 -Component frontend`; see
[`../deploy/README.md`](../deploy/README.md) for the registry workaround and manual steps.
