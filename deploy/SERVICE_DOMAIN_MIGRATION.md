# Shared service domain migration ? 2026-10-21

Current backend update: [shared-gateway cutover](BACKEND_GATEWAY_CUTOVER.md).
The backend canonical domain now points to `.9`; the direct `.11` listener below is
retained as compatibility for frontend `.6`, whose SSH is unavailable.

## Live endpoints

| Service | Canonical name | Address | Verified |
|---|---|---|---|
| AI gateway | tianyan.ai | 192.168.100.9 | Web/API; phase 1 |
| Gitea | git.digitaltransformation-fa.srt | 192.168.100.7 | Web, health, API version, advertised canonical URL |
| Docker Registry | registry.digitaltransformation-fa.srt | 192.168.100.24 | v2 API, existing catalog, image digest, Docker pull |
| Threadline backend | backend.digitaltransformation-fa.srt | 192.168.100.9 | HTTPS, health, existing read API |

All four names use the existing SRT AI Platform Root CA. Existing client trust remains
valid. Windows certificate-store checks returned HTTP 200 and TLS verification 0 for
all three new service endpoints, using the normal names and direct internal connections.
Previous service names remain accepted for existing deployment artifacts and clients.

Gitea server DOMAIN, SSH_DOMAIN and ROOT_URL now advertise the new canonical hostname.
The actual SSH service exposure was not changed; changing SSH_DOMAIN does not publish
Gitea's SSH listener. Git operations should use the HTTPS clone URL.

Registry storage was not copied or replaced: its catalog has the same 34 repositories.
Nginx image digest verified through the new endpoint:
`sha256:7e89aa6cabfc80f566b1b77b981f4bb98413bd2d513ca9a30f63fe58b4af6903`.
Docker pull succeeded on backend `.11` and Worker `.25`.

## DNS and host aliases

The shared `E:\Projects\cert\cert\dxfa-hosts.sh` and repo copy have 17 entries:
the 11 new service/host names plus six compatibility service aliases.
The list is installed in Windows hosts on the administrator workstation and on Linux
`.4`, `.5`, `.6`, `.7`, `.9`, `.11`, `.13` and `.24`, plus Worker `.25`.
Each hosts file was backed up and unrelated aliases/comments preserved.
`E:\Projects\cert\migration-status.json` records exact backup paths.

Internal host aliases are `db.tianyan.ai`, `core.tianyan.ai`,
`frontend.digitaltransformation-fa.srt`, `nas.tianyan.ai`, `agent.tianyan.ai`,
`lot.digitaltransformation-fa.srt`, and `test.digitaltransformation-fa.srt`.
These names identify machines and do not imply new HTTPS listeners for their native
DB/NFS/SSH/other services. The spelling `lot` follows the user-provided list.
DB and other existing service connections keep their existing IP configuration.

Central DNS was not changed. Other users need the shared Windows hosts helper or
matching internal DNS records. Run the helper as Administrator; existing CA trust
needs no reinstall. Browser/CLI proxy configuration must bypass the internal domains
when an outbound proxy is configured.

NAS `.10` does not accept this SSH connection, IoT `.14` has no verified SSH host key,
and Test `.15` did not answer SSH. Their names are mapped on managed clients, but
host-internal configuration was not changed or claimed verified. Agent `.13` was
reachable as `jmagent` and received the aliases. LLM `.26` is outside the new host-name
list and had no Docker/passwordless sudo; the attempted host rollout did not apply
there. Its existing gateway endpoint remains available.

## Original direct backend TLS entry (compatibility listener)

Public distribution certificates:
- `git.digitaltransformation-fa.srt.crt`: old Git SANs/IP retained; existing Git key reused.
- `registry.digitaltransformation-fa.srt.crt`: old Registry SANs/IP retained; existing key reused.
- `backend.digitaltransformation-fa.srt.crt`: new key generated and retained only on `.11`.

No CA/leaf private keys are in `E:\Projects\cert`. The CA private key remains in the
administrator PKI folder. The shared inventory now contains 16 public certificates.
SAN templates are under `deploy/cert/` and the shared `cert/` directory.

Backend HTTPS runs as a separate `backend-domain-tls` container from
`/home/jmadmin/domain-tls/docker-compose.yml`, publishing ports 80 and 443.
The image is pinned by the digest above. `backend-host:host-gateway` reaches the
existing Threadline `:7310` and IAM `:7300` upstreams without changing those services.
The proxy copies the original gateway's network allowlist/API-key exchange rules.
Its protected upstream authentication header was transferred server-to-server in
memory into a mode-600 file; no secret was saved locally or displayed.

The current Threadline read route is `/api/v1/tl/machines/{mcno}/sizemark-ocr`.
It returned 200 without credentials through both the old and new endpoints, matching
the existing upstream behavior. This rollout does not claim strict authentication was
verified. Port 7300 was not listening during discovery; an authenticated API-key exchange
was not tested or repaired as part of this domain change.

## Deployment configuration

Git tooling, AI_PLATFORM deployment settings, Registry trust/health helpers, NAS-backup
image reference and AI Service production image fallback now use the new names.
The local AI_PLATFORM `gitea` Git remote was updated; its GitHub `origin` was unchanged.
Next frontend builds use `https://tianyan.ai/api/ai` from deployment config. The currently
running frontend still uses the compatible old API hostname; no app image was upgraded.

Existing Compose image references on `.5`, `.6`, `.7`, `.9` and `.24` were updated to
use the new Registry hostname. New local image tags point at the exact running image
IDs; application containers were not recreated just to rename an image reference.
Backups are under each host's `~/domain-migration/<UTC timestamp>/` with mode 600.
On `.24`, the old Registry container label refers to a missing
`/home/jmadmin/docker-compose.yml`; that missing file was skipped. The existing Registry
process and storage are unchanged; reconstructing its source Compose is separate work.

Worker `.25` Docker NO_PROXY now also covers `.digitaltransformation-fa.srt`,
`tianyan.ai` and `.tianyan.ai`, via `zz-domain-no-proxy.conf`. The existing proxy
credentials/file were retained. Docker was restarted, prior Worker/CI runner containers
were restored and Docker pull through the new Registry passed.

## Validation and limits

- New certificate signatures and public keys verified; same Root CA.
- Candidate and live Nginx syntax checks passed.
- Git/Registry proxy containers had stale file bind mounts from earlier operations;
  only these proxies were recreated with the same image IDs to load current files.
- New and previous Git/Registry endpoints return 200; Gitea advertises the new URL.
- New and old backend health and the existing Threadline read API return 200.
- Registry catalog count and manifest digest verified; Docker pull passed on two hosts.
- All three new endpoints pass the existing Windows trust store.
- Windows/Linux host helpers and private-key exclusion verified.
- No authenticated browser login, Git push, image push, backend API-key exchange,
  database login, NAS UI login or IoT/Test service interaction was performed.

Reusable checks: `E:\Projects\cert\tools\verify-service-domains.py` and
`verify-gateway.py`. These test public endpoints without exposing credentials.

## Rollback

Git proxy backup:
`/home/jmadmin/gitea-stack/nginx/nginx.conf.bak-domain-20261021T022653Z`.
Git Compose/app.ini backups:
`/home/jmadmin/gitea-stack/nginx/domain-migration-20261021T022653Z/`.
Restore the old Gitea environment settings/Compose and recreate only Gitea with the
same image; restore Nginx content, test and reload. Backups contain secrets: do not print them.

Registry proxy backup:
`/home/jmadmin/registry-tls/nginx.conf.bak-domain-20261021T022650Z`.
Restore content into the mounted file inode, test and reload. If mounts are stale,
recreate only the proxy with its existing image and pull disabled.

Backend: stop/remove only the `backend-domain-tls` Compose service to remove the new
TLS listener. Existing Threadline, IAM, OCR and monitor services are separate and retained.
Private key/header files remain in `/home/jmadmin/domain-tls/certs/` for review.

Hosts: restore the reviewed timestamped backup from migration-status.json. Windows
helper creates its own `.tianyan-*.bak`. Review later changes before restoring.
Worker proxy: remove only the new `zz-domain-no-proxy.conf`, daemon-reload and restart
Docker; the original proxy configuration remains intact. Restore prior running workloads.
Restore image-reference Compose backups if reversing the Registry naming migration;
keep image IDs unchanged and do not print private Compose/environment backups.
