# Deployment Toolkit

`deploy.ps1` currently handles the release in this order:

1. AI Service
2. AI Worker
3. Edge Agent ARM64 artifact build (manual device deployment)

Frontend deployment is temporarily excluded from `-Component all` while its Docker build is being
adapted to use npmmirror. `-Component frontend` remains available for an explicit test, but should
not be used for the production release yet.

It is a dry-run by default. Remote mutation and registry push require `-Execute`.

## Prerequisites

- Docker, Go, OpenSSH `ssh`/`scp`, and PowerShell 7 or Windows PowerShell 5.1.
- Docker login to the internal registry.
- SSH key authentication to platform and worker hosts.
- Remote deployment directories already contain a secret `.env`.
- Deployment users can run Docker.

No password, token, `.env`, or camera credential is copied by this toolkit.

## Configure

```powershell
Copy-Item deploy/config.example.psd1 deploy/config.psd1
notepad deploy/config.psd1
```

`config.psd1` is ignored by Git. Replace hosts/users/directories to match the environment.

## Dry-run

Dry-run still builds local artifacts so build failures are found, but skips registry pushes and
remote mutations:

```powershell
.\deploy\deploy.ps1 -Component all
```

Skip expensive local builds when checking command generation:

```powershell
.\deploy\deploy.ps1 -Component all -SkipBuild -SkipPush
```

## Deploy

```powershell
.\deploy\deploy.ps1 -Component all -Version 0.1.0 -Execute
```

This deploys AI Service and AI Worker, then creates the Edge Agent artifact for manual installation.
It does not build or deploy the frontend.

Or deploy one component:

```powershell
.\deploy\deploy.ps1 -Component ai-service -Version 0.1.0 -Execute
.\deploy\deploy.ps1 -Component ai-worker  -Version 0.1.0 -Execute
.\deploy\deploy.ps1 -Component edge-agent -Version 1.0.0
.\deploy\deploy.ps1 -Component frontend   -Version 0.1.0 -Execute
```

Use immutable SemVer tags. The script does not publish `latest`. Platform/worker Compose receives
the exact tag as an environment override.

## Rollback

Containers:

```powershell
.\deploy\deploy.ps1 -Component ai-service -Version <previous-version> -Execute -SkipBuild -SkipPush
```

### Manual Edge Agent deployment

The script only produces:

- `artifacts/edge-agent-linux-arm64-<version>`
- its `.sha256` checksum

Copy and install it manually:

```powershell
scp .\artifacts\edge-agent-linux-arm64-1.0.0 user@192.168.89.220:/tmp/edge-agent
```

```bash
sha256sum /tmp/edge-agent
sudo cp /usr/local/bin/edge-agent /usr/local/bin/edge-agent.previous
sudo install -m 0755 /tmp/edge-agent /usr/local/bin/edge-agent
sudo systemctl restart edge-agent
sudo systemctl status edge-agent --no-pager
curl -fsS http://localhost:9090/api/status
```

If verification fails, restore the previous binary:

```bash
sudo cp /usr/local/bin/edge-agent.previous /usr/local/bin/edge-agent
sudo systemctl restart edge-agent
```

Database migrations are intentionally not run by this script. Apply and back them up as a separate,
reviewed release step before AI Service deployment, following `docs/releasing.md`.
