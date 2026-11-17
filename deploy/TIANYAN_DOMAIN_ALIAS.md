# TIANYAN domain alias rollout ? 2026-10-21

## Result

The gateway `192.168.100.9` serves `tianyan.ai` alongside all existing AI Platform
names. Frontend/backend remain on `.6`/`.5`. No application images were upgraded.
The API remains `ai-service:1.10.32-migrate-fix`.

## Certificates

`E:\Projects\cert\tianyan.ai.crt` was issued with the existing SRT AI Platform Root CA.
SANs: `tianyan.ai`, `ai.dxfa.srt`, `dx.ai-vision.srt`, `srt-platform.ai`, IP `192.168.100.9`.
Expires 2028-11-26 06:41:03 UTC. It uses the existing gateway `server.key`; no private
keys were copied into the shared distribution directory or transferred to clients.
The old `server.crt` and Root CA are unchanged. SAN template: `deploy/cert/tianyan.ai.ext`.

Gateway certificate: `/home/jmadmin/gateway/nginx/certs/tianyan.ai.crt`.
As of 2026-11-05, a dedicated `tianyan.ai` TLS block uses this certificate; the legacy AI block keeps `server.crt`.

## Backend and compatibility

`https://tianyan.ai` was appended to `BROWSER_ALLOWED_ORIGINS` in the backend host's
`.env`. The running API image was pinned and only the API container was recreated.
All prior runtime environment values except the browser origin list were preserved.
Keep this origin in future production deployments; retain the old origin during transition.

The deployed frontend still calls `https://ai.dxfa.srt/api/ai`. No frontend build was
needed for this alias phase. Both domains must resolve on client machines. Existing
S3 signed URLs and Worker/Edge connections remain on their prior URLs.
New browser origin means a separate localStorage session; users sign in again.

## Client DNS ? pending rollout

Existing Root CA installations already trust the new certificate. No CA reinstall is needed.
Configure internal DNS `tianyan.ai A 192.168.100.9`. The normal workstation resolver
returned `54.215.31.113` before internal overrides; public DNS was not changed.
The administrator workstation now has both gateway aliases in its Windows hosts file and
normal-name HTTPS to `tianyan.ai` returned 200 with Windows TLS verification result 0.
Other client machines still need internal DNS/hosts configured.

For Windows users without central DNS, distribute `deploy/set-tianyan-hosts.ps1`
(or `E:\Projects\cert\set-tianyan-hosts.ps1`) and run as Administrator:

```powershell
powershell -ExecutionPolicy Bypass -File .\set-tianyan-hosts.ps1
```

The script backs up hosts, updates the two gateway names, preserves unrelated aliases
and comments, and flushes DNS. It is idempotent. Linux helper copies in `deploy/cert/`
and the shared distribution include both old service names and the user's new host aliases.
Other proposed service names have not had their application URLs or certificates migrated.

## Verification

- New certificate signature validated against the existing Root CA and public key
  matched to the existing gateway certificate; old hostnames retained.
- Isolated Nginx candidate check passed, followed by live `nginx -t` and graceful reload.
- Both domains: root and API health 200; new frontend static asset 200.
- Both domains with either allowed browser origin: health 200, preflight 204,
  protected projects endpoint 401 with matching CORS response.
- Unapproved origin: 403 without an allow-origin header.
- Windows certificate store: direct request to `.9` with SNI `tianyan.ai`, HTTP 200,
  TLS verification result 0; internal CA revocation lookup disabled (`--ssl-no-revoke`),
  certificate chain and hostname verification enabled.
- Windows hosts helper: unrelated alias/comment retained and repeat execution unchanged.
- No authenticated browser login, upload, or live-stream session was exercised.

## Rollback

Gateway backup: `/home/jmadmin/gateway/nginx/nginx.conf.bak-tianyan-20261021T021349Z`.
Restore its contents into the existing `nginx.conf` inode (it is a file bind mount),
run `docker exec gateway-nginx-1 nginx -t`, then `nginx -s reload` inside the container.
The old certificate/key remain in place. Revert the repo gateway config with the rollback.

Backend environment backup: `/home/jmadmin/.env.bak-tianyan-20261021T021403Z` (mode 600).
To remove the origin, restore the environment backup and recreate only `ai-service`
using `/home/jmadmin/docker-compose.prod.yml` with `AI_SERVICE_IMAGE=ai-service:1.10.32-migrate-fix`,
`--no-deps --pull never --no-build`. Check API health afterwards.
Restore a client's timestamped `.tianyan-*.bak` hosts file only after reviewing any later changes.


## SNI compatibility deployment (2026-11-05)

Gateway .9 now selects certificates using separate static TLS server blocks:

- `tianyan.ai`: `tianyan.ai.crt`.
- `ai.dxfa.srt`, `dx.ai-vision.srt`, `srt-platform.ai`, gateway IP and clients without SNI: the original `server.crt`.
- Other services retain their existing certificates and routing.

Both AI blocks have identical routes and use the existing `server.key`. Static blocks avoid requiring nginx workers to read the mode-0600 key during each handshake. Keep their route changes synchronized. No key, CA, application image, DNS or hosts entries were changed.

The candidate passed `nginx -t` in an isolated container using the production image digest, followed by live validation and graceful reload. All 17 pre-existing hostname/IP certificate fingerprints matched the saved live baseline. Old and new AI hosts passed TLS 1.2/1.3, page/static asset, API health, unauthenticated protection and the existing approved-origin CORS checks. No-SNI and an IP client trusting the old leaf certificate passed. Backend health, LLM models and Peeko page/auth checks passed.

Repeat checks from the administrator workstation:

```powershell
python E:/Projects/cert/tools/verify-gateway-cert-compat.py
python E:/Projects/cert/tools/verify-gateway.py
```

These checks connect directly to .9 and do not prove client DNS or authenticated device/browser workflows. Existing issues remain: duplicate workstation `dx.ai-vision.srt` hosts mappings; absent `srt-platform.ai` resolution; API Origin rejection for `dx.ai-vision.srt` and `srt-platform.ai`; Material upstream connection refusal; Holiday, IAM and Test upstream timeouts. The compatibility checks preserve existing CORS rules; they do not claim all historical browser origins are accepted.

Deployment evidence and rollback backup on .9:
`/home/jmadmin/gateway/nginx/sni-compat-20261105T072858Z/`
contains `metadata.json`, `baseline-fingerprints.json`, `deployment-result.json`, `nginx.conf.candidate` and `nginx.conf.before`.

To roll back this deployment, copy the contents of `nginx.conf.before` into the existing `/home/jmadmin/gateway/nginx/nginx.conf` inode, validate with `docker exec gateway-nginx-1 nginx -t`, and run `docker exec gateway-nginx-1 nginx -s reload`. Keep the inode because nginx.conf is a file bind mount. This restores the pre-deployment state, where tianyan.ai has a hostname mismatch. Do not restore the much older October backup for this change.
