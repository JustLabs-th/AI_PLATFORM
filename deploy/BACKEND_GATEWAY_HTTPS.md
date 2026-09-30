# HTTPS for the factory backend (IAM + Threadline) through the gateway

Status (2026-09-30): **step 1 (gateway) applied and verified**; steps 2-4 (IAM and Threadline
switched to the HTTPS issuer) not applied yet. Backup on the gateway:
`~/gateway/nginx/nginx.conf.bak-backend-https-20260930070115`. From a Windows machine use
`curl --ssl-no-revoke` (Schannel cannot check revocation for the internal CA, which has no CRL).

## Target

```text
clients ──HTTPS──> 192.168.100.9  nginx (gateway-nginx-1, existing container)
                     ├─ iam.dxfa.srt      ──HTTP──> 192.168.100.11:7300  Factory IAM
                     └─ backend.dxfa.srt  ──HTTP──> 192.168.100.11:7310  Threadline
```

The applications keep running on 192.168.100.11. The gateway only terminates TLS. Both names use
one certificate (SAN `backend.dxfa.srt`, `iam.dxfa.srt`, IP `192.168.100.9`) signed by
`SRT AI Platform Root CA`, which Edges, workers and clients already trust
(`manual-install-cert.md`). Do not add the retired names `dx.ai-vision.srt` / `srt-platform.ai`.

Files:

| File | Purpose |
|---|---|
| `deploy/cert/backend.dxfa.srt.ext` | certificate extensions (SAN) |
| `C:\Users\LEMEL\.srt-platform-pki\backend.dxfa.srt.{key,csr,crt}` | issued 2026-09-30, valid to 2029-01-02; **key never leaves the admin machine and gateway** |
| `deploy/nginx.gateway.prod.conf` | live gateway config (copied from 192.168.100.9 on 2026-09-30) **plus** 2 upstreams and 4 server blocks (80/443 for each name). Nothing existing was changed |

Re-check that the live file did not change since (`diff` against `~/gateway/nginx/nginx.conf`)
before deploying; the file in git had drifted from the live one before this change.

## 0. Prerequisites

- DNS A records `iam.dxfa.srt` and `backend.dxfa.srt` -> `192.168.100.9` (DNS administrator).
  Until then use a hosts entry on the test machine only.
- Hosts on 192.168.100.11 cannot resolve names; containers there need `extra_hosts` (step 3).

## 1. Gateway (192.168.100.9), zero downtime

The compose file bind-mounts the single file `nginx/nginx.conf`. Overwrite its **content** (`cat >`);
never `mv` a new file over it, or the container keeps reading the old inode.

```bash
scp deploy/nginx.gateway.prod.conf  jmadmin@192.168.100.9:/tmp/nginx.new
scp <pki>/backend.dxfa.srt.crt <pki>/backend.dxfa.srt.key jmadmin@192.168.100.9:/tmp/
ssh jmadmin@192.168.100.9
  cd ~/gateway/nginx
  cp nginx.conf nginx.conf.bak-backend-https-$(date +%Y%m%d%H%M%S)
  install -m 644 /tmp/backend.dxfa.srt.crt certs/ && install -m 600 /tmp/backend.dxfa.srt.key certs/
  # test the candidate with the real image, without touching the running container
  docker run --rm -v /tmp/nginx.new:/etc/nginx/conf.d/default.conf:ro \
      -v $PWD/certs:/etc/nginx/certs:ro dx.registry.srt/nginx:alpine nginx -t
  cat /tmp/nginx.new > nginx.conf
  docker exec gateway-nginx-1 nginx -t && docker exec gateway-nginx-1 nginx -s reload
  rm /tmp/nginx.new /tmp/backend.dxfa.srt.key
```

Verify (IAM and Threadline still issue `http://` tokens at this point; only the proxy is checked):

```bash
curl --cacert srt-platform-root-ca.crt --resolve iam.dxfa.srt:443:192.168.100.9 https://iam.dxfa.srt/health/live
curl --cacert srt-platform-root-ca.crt --resolve backend.dxfa.srt:443:192.168.100.9 https://backend.dxfa.srt/health/live
curl -sk -o /dev/null -w '%{http_code}\n' https://ai.dxfa.srt/     # existing site must still answer
```

Rollback: `cat nginx.conf.bak-backend-https-<ts> > nginx.conf && docker exec gateway-nginx-1 nginx -s reload`.

## 2. Factory IAM (192.168.100.11, `~/srt-iam/.env`)

```text
AUTH_ISSUER=https://iam.dxfa.srt
AUTH_JWKS_URL=https://iam.dxfa.srt/.well-known/jwks.json
IAM_COOKIE_SECURE=true
IAM_TRUSTED_PROXIES=192.168.100.9
```

Without `IAM_TRUSTED_PROXIES` every client looks like 192.168.100.9 to IAM, so rate limits and
lockouts are shared by all users. `docker compose up -d --force-recreate`, then check
`https://iam.dxfa.srt/.well-known/oauth-authorization-server` shows the new issuer.

**The issuer is part of every token.** Tokens issued earlier stop validating; users sign in again.
Login clients: existing redirect URIs stay valid (they are per application), but any application
that pins the old issuer must be changed in the same window. Do IAM and Threadline together.

## 3. Threadline (192.168.100.11, `~/srt-threadline`)

`.env`:

```text
AUTH_ISSUER=https://iam.dxfa.srt
AUTH_JWKS_URL=https://iam.dxfa.srt/.well-known/jwks.json
# remove: AUTH_JWKS_ALLOW_INSECURE_HTTP=true
```

The SDK fetches JWKS with `httpx`, which does not know the internal CA, and the host cannot
resolve names. Add to `docker-compose.yml` (service `app`) and place `srt-platform-root-ca.crt`
(public certificate only) next to it:

```yaml
    extra_hosts:
      - "iam.dxfa.srt:192.168.100.9"
    environment:
      SSL_CERT_FILE: /certs/srt-platform-root-ca.crt
    volumes:
      - ./srt-platform-root-ca.crt:/certs/srt-platform-root-ca.crt:ro
```

`SSL_CERT_FILE` replaces the default CA bundle for the whole container: fine because Threadline
only talks to IAM and SQL Server (`TrustServerCertificate=yes`, no verification). Add any other
HTTPS dependency's CA to the same file if that changes.

## 4. Verify end to end

1. Service-account token from `https://iam.dxfa.srt/oauth/token`, call
   `https://backend.dxfa.srt/api/v1/machines/01/sizemark-ocr` -> 200.
2. Re-run the Threadline pilot scenarios (`srt-threadline-service/docs/PILOT.md`): user of SRT2 200,
   other factory 403 `FACTORY_ACCESS_DENIED`, no permission 403, no token 401.
3. `docker logs srt-threadline` shows no `jwks` errors; IAM logs show real client addresses.
4. Update Edge / AI_Platform HTTP tool base URLs to the HTTPS names.

## 5. After go-live

- Ask the host administrator to restrict 192.168.100.11 ports 7300/7310 to 192.168.100.9 (they are
  still plain HTTP and reachable by anyone on the network; no sudo for us).
- Switch `APP_ENV` to `production` only after the dev-environment gaps in
  `srt-iam-service/docs/06_DEPLOYMENT.md` are closed.
- Optional, separate change: remove the retired names from the `ai.dxfa.srt` server block and
  certificate (`deploy/cert/ai.dxfa.srt.ext`).
