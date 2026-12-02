# Shared gateway: Caddy

## Current state: Peeko and FA publication removed (2026-11-30)

At the operator's explicit request, gateway publications for `peeko.ai`,
`admin-digitaltransformation-fa.srt` and `digitaltransformation-fa.srt` were removed.
Active inventory is now **8 names/IP entries and 39 application routes**.
`backend.digitaltransformation-fa.srt` remains: the running inspection service
uses it for company login, and the FA deployment still references it in its config.

Production verification passes 41/41, retirement checks 34/34, smoke 10/10 and
real backend clients .100.6/.100.15 pass 4/4. Canary proxy/streaming checks pass
39/39. Production was gracefully reloaded with zero container restarts.

This removes gateway publication; DNS records, certificate files and upstream
installations remain. Retired hosts cannot fall through to another application.
Backup: `/home/jmadmin/gateway/backups/caddy-pre-peeko-fa-removal-20261130`.
`remove-peeko-fa.sh` records the one-time deployment and automatic error rollback.

To undo only this latest removal, restore that backup's `Caddyfile` in place and
its `routes.json` and `retired.json`, then gracefully reload Caddy. The earlier
cleanup and original nginx migration remain historical records below.

## Earlier cleanup: retired routes removed (2026-11-30)

Production `.9:80/443` now serves **11 names/IP entries and 43 application routes**.
The operator instructed removal of every retirement candidate except the three
retained material/curing entries, and explicitly retired the three old AI aliases.

Removed host routes:

- `bifrost.digitalx.srt`, `key-portal.digitalx.srt`, `llm.dxfa.srt`
- `iam.dxfa.srt`, `test.digitaltransformation-fa.srt`
- `ai.dxfa.srt`, `dx.ai-vision.srt`, `srt-platform.ai`

Removed dedicated AI routes: `/holiday/`, `/holiday/api/`, `/docs`, `/docs/`, and
the legacy `/admin` proxy to `.100.24:3000`. The current frontend's admin pages
remain available through the frontend; no request is sent to that old portal.

**Retained unchanged:** `/api/material/` -> `.89.222:8081`, `/curing` and `/curing/`
-> `.100.11:3000`, `/api/curing/` -> `.100.11:7200`. TIANYAN and the IP entry,
backend/inspection/curing services, FA production, Peeko/admin, RAGFlow, Homarr,
Coolify and Ant Queen remain. The default no-SNI entry uses the existing IP leaf.

Unknown/retired HTTP hosts return 404 rather than redirecting to a surviving app;
HTTPS hosts return 404 or reject TLS when no matching certificate exists. A generic
HTTPS fallback prevents unknown hosts falling through to a live frontend. DNS
records, certificates and the upstream installations are retained; this change
removes their gateway publication. No DNS/PKI data was deleted.

Verified: canary proxy/streaming 43/43, retired hosts/upstreams and retained target
checks 25/25, production certificates/stable statuses 47/47, smoke 10/10, real
allowlisted clients 5/5. Candidate deployed with graceful reload; container restart
count stayed zero. `retired.json` records the operator's requested scope.

Backup before cleanup: `/home/jmadmin/gateway/backups/caddy-pre-retirement-20261130`.
To undo **this cleanup only**, restore the backup in place and reload:

```bash
cd ~/gateway/caddy
cat ../backups/caddy-pre-retirement-20261130/Caddyfile > Caddyfile
cp ../backups/caddy-pre-retirement-20261130/routes.json routes.json
docker exec gateway-caddy-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Current read-only verification:

```bash
cd ~/gateway/caddy
python3 smoke.py --ca srt-platform-root-ca.crt
python3 verify_production.py --ca srt-platform-root-ca.crt
python3 verify_retirement.py --ca srt-platform-root-ca.crt --container gateway-caddy-caddy-1 --port 443 --http-port 80
```

`apply-retirement.sh` is the one-time reviewed deployment procedure; it deliberately
refuses a second application after its original-config checksum changes. For future
canaries, set `CADDY_CONFIG_FILE=./Caddyfile.candidate` on the canary Compose command
to mount a staged file without changing production.

## Initial migration record (historical; superseded where noted above)

Gateway: `192.168.100.9`. Prepared from the live nginx configuration on 2026-11-30.
The Caddyfile covers 19 hostnames/IP entries and 66 application routes. nginx and
Technitium DNS are separate containers; the migration does not change DNS.

**Deployed 2026-11-30:** `gateway-caddy-caddy-1` serves production 80/443.
`gateway-nginx-1` and the canary are stopped and retained. Production verification
passes 80/80 checks; the two real platform clients and Peeko workstation pass 5/5.
Backup: `/home/jmadmin/gateway/backups/caddy-cutover-20261130T051846Z`.

## Scope

The operator confirmed that IAM API-key exchange/cache and Bifrost JSON response
substitution are retired. These are omitted. Factory IAM's hostname and ordinary
Bifrost/Keycloak/key-portal proxy routes remain for compatibility. API keys are no
longer exchanged for JWTs at this gateway; application authentication remains the
upstream application's responsibility. The Bifrost session-check response passes
through without changing `has_valid_token`.

Certificates and keys are loaded read-only from `~/gateway/nginx/certs` using the
original per-host selection. No CA or private key is generated or copied into this
repository. Automatic HTTPS issuance is disabled; certificate renewal remains the
existing PKI process. Legacy no-SNI/IP clients retain the original certificate.
TLS 1.2 and 1.3 and HTTP/1.1 and HTTP/2 remain enabled.

Docker bridge networking and published ports match nginx's deployment model and
preserve actual remote client addresses. Host-network canary testing initially
failed for external clients despite passing on the gateway; the final canary uses
the bridge deployment and has passed from the real allowlisted clients. No host
firewall rule was changed. The admin API stays on loopback **inside** the container,
with no host port published; use `docker exec ... caddy reload` for configuration
reloads. Mounts are files, so replacing a host file by rename requires container
recreation; write in place when a simple reload is intended.

Access logging stays disabled on the existing confidential application hosts and
the external login route. Other access logs and runtime errors strip query strings
and all request headers, retaining useful paths/statuses. This also excludes custom
API-key/token headers. Unlike nginx's selective query filter, all query strings are omitted
from Caddy logs. Incoming forwarded IP headers cannot grant allowlist access.

## Files and deployment

- `Caddyfile`: shared proxy snippets, AI route snippet, per-host TLS and allowlists.
- `routes.json`: reviewed route inventory from the nginx snapshot.
- `compose.yml`: production, ports 80/443; digest-pinned Caddy 2.11.9 image.
- `compose.canary.yml`: override publishing 8088/8443, restart disabled.
- `switch.sh`: validates the snapshot, backs up nginx, switches ports, runs smoke
  checks, and restores nginx automatically on failure.
- `rollback.sh`: stops production Caddy and starts the retained nginx container.
- `verify_production.py`: checks all 19 fingerprints against the mounted leaf
  certificates and stable live HTTP statuses against the recorded nginx baseline.

The image was pulled on the workstation and transferred with `docker save/load`:
the gateway cannot resolve Docker Hub through its system resolver. No registry
settings or DNS settings were changed.

Install the reviewed files under `~/gateway/caddy` on `.9`. The public root CA
(`srt-platform-root-ca.crt`) is copied there for test clients only; it is not a key.

```bash
cd ~/gateway/caddy
docker compose -p gateway-caddy-canary -f compose.yml -f compose.canary.yml up -d --pull never
python3 verify_gateway.py --ca srt-platform-root-ca.crt
python3 probe_routes.py --ca srt-platform-root-ca.crt
python3 verify_security.py --ca srt-platform-root-ca.crt
python3 smoke.py --ca srt-platform-root-ca.crt --port 8443

# This command changes production. Obtain operator approval first.
bash switch.sh --execute

# Explicit rollback; no configuration rewrite is needed.
bash rollback.sh --execute
```

`switch.sh` refuses to proceed if either the host nginx source or its live mounted
file differs from snapshot SHA-256
`248c00bab98db12145e023c91ccd16dacf401944744f1d65f538e237ff7292e8`.
Backups go to `~/gateway/backups/caddy-cutover-<UTC>` with mode 700. nginx remains
installed and stopped after success. Existing long-lived connections can reconnect
during the brief port handover; the migration does not preserve nginx TCP sessions.

## Verification and limits

- Real allowlisted factory clients `.100.6` and `.100.15`: inspection/curing health
  200 through both nginx and Caddy; Peeko admin 200 from workstation `.89.222`.
- Certificate fingerprints match nginx on all 19 configured names/IPs; no-SNI,
  TLS 1.2/1.3, HTTP redirect, access/error-log redaction are checked independently.
- The disposable echo clone checks all 57 proxy routes plus SSE first-event delivery
  and WebSocket upgrade/frame delivery: 59/59. It preserves encoded paths and query
  bytes and the MinIO Host. It relaxes client allowlists **only in that disposable
  clone**, while real canary denial and real permitted clients are tested separately.
- Deliberately breaking the AI prefix rewrite in the clone yields 55/59; restoring
  the real config yields 59/59. Thus the route/streaming checks detect real failures.
- Live HTTP/TLS comparison has five baseline-problem observations: IAM and test FA
  return nginx 504 versus Caddy 502 on unavailable upstreams; the holiday portal
  exceeds the probe timeout on the three AI host aliases tested. These are not
  counted as passes. `/docs/` already returns 404: nginx has no docs volume mounted.
- The saved full comparison is 109/122: five baseline observations above and eight
  invalid loopback-source/DNAT probes. Those eight were superseded by the corrected
  Docker-peer spoof tests, which pass 8/8 in `spoof-results.json`. Do not interpret
  the invalid transport probes as application denials or as passing checks.
- The old shared certificate script passes its 17 certificate, protocol, no-SNI,
  AI page/asset/auth/CORS and backend checks, then fails its obsolete expectation
  of anonymous LLM models returning 200. The actual pre-migration nginx baseline
  and production Caddy both return 401; `verify_production.py` confirms that behavior.
- `llm.dxfa.srt` retains its existing unverified HTTPS upstream policy. Bifrost and
  key-portal retain their existing CA verification, SNI and explicit upstream Host.
- No real user sign-in, LLM generation, 2-GB upload or production signed object
  download was created by these checks. MinIO signature-sensitive bytes were checked
  against the echo upstream, and anonymous MinIO denial against the real service.

The JSON result files alongside this runbook record the actual observations; the
overall Phase 11 production-hardening work remains in progress.
