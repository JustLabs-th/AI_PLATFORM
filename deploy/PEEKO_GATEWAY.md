# Peeko gateway publication — 2026-10-21

The administrator authorized publishing both surfaces after installing D068 and opening service-host firewall access from the gateway. This supersedes the earlier instruction to keep administration on loopback.

| HTTPS name | Gateway | Upstream | Client access |
|---|---|---|---|
| `peeko.ai` | `192.168.100.9` | `192.168.100.13:8089` | Existing internal-network gateway policy |
| `admin-digitaltransformation-fa.srt` | `192.168.100.9` | `192.168.100.13:8090` | `192.168.89.222` only, enforced by nginx and the service |

The gateway uses `peeko.ai.crt`, covering both names, signed by the existing SRT AI Platform Root CA, with the existing gateway key. Existing clients that trust this CA do not reinstall it. Both names resolve to `.9` through hosts entries on the administrator workstation and eight managed Linux hosts (`.4`, `.5`, `.7`, `.9`, `.11`, `.13`, `.24`, `.25`). Central DNS and other clients were not changed. Shared Windows/Linux helpers contain 20 aliases and are mirrored in `AI_PLATFORM/deploy`.

## Service settings

Host: `.13`, system unit `srt-company`, configuration `/home/jmagent/srt-agents-service-20261020/company/service-8089.toml`:

```toml
[service]
listen = "192.168.100.13"
port = 8089
trusted_proxies = ["192.168.100.9"]
admin_listen = "192.168.100.13"
admin_port = 8090
admin_allowed_clients = ["192.168.89.222"]
secure_cookie = true
```

Other service settings and credentials were preserved. Native listeners replace the earlier loopback relays; all four relay units are inactive and disabled. UFW allows `.9` to the two application ports before denying other clients; SSH and monitoring remain allowed. The administrator installed D068 while the gateway task was underway; the gateway task set native chat listen and enabled secure cookies only after both HTTPS names passed verification. Service restarts clear signed-in sessions.

nginx **sets** `X-Forwarded-For $remote_addr`, replacing any client-supplied value. Keep the Admin address list identical on the service and gateway when adding an administrator or changing workstation IP. Update both configs and restart the service/reload nginx. A shared office-network allowlist is not used for Admin.

## Verification and remaining scope

- Windows normal-name HTTPS: both pages `200`, TLS verification `0`, peer `.9`, using the installed CA without `-k`.
- Anonymous `/api/me`: `401` on both surfaces; chat `/api/admin/status`: `404`.
- Windows direct TCP connections to `.13:8089` and `.13:8090`: timeout.
- A second machine `.7` receives Admin `403`, including with a forged allowlisted client header.
- Eleven failed chat sign-ins from Windows: ten `401`, then `429`; forged forwarding header remains `429`; `.7` still receives `401`. The reserved system account is refused by the chat surface before password verification/company authentication, so no real account password was tested or locked.
- Candidate D068 code: 61 tests pass on Ubuntu; deployed source SHA-256 matches the tested source (`0a9b11235938393ac6b71e273cbed1c849dc2cfbe1ccbb8acca710a74586c591`). Earlier missing-assets and obsolete-fixture failures were retained.
- Existing TIANYAN/AI frontend, static asset, API health, CORS allow/deny and anonymous protection checks pass after nginx reload.

A real employee sign-in, authenticated cookie inspection and a complete agent conversation were not exercised. `secure_cookie=true` and the running service were read back; no successful authentication is implied by anonymous tests.

[Sanitized evidence](../../srt-agents/docs/test-results/2026-10-21/d068-live-rollout/).

## Backups and rollback

- Gateway configuration before final publication: `/home/jmadmin/gateway/nginx/nginx.conf.bak-d068-publish-20261021T095339Z`.
- Service config backups, test candidate and results: `/home/jmagent/ingress-migration/d068-20261021T094356Z/` (private host directory; configuration backups must not enter the public certificate distribution).
- Each host has a timestamped `/home/<user>/domain-migration/peeko-*/hosts.before`; Windows helper also saves its original hosts file.
- Old relay definitions are retained in `/home/jmagent/ingress-migration/peeko-20261021T092812Z/` for reference. Do not enable them while native listeners use these ports.

For gateway rollback, restore the required server blocks from a reviewed backup, test nginx and reload, preserving the mounted config file's inode. The pre-publication backup lacks the final Admin route. Do not restore a service backup blindly: pre-chat backups retain the old chat loopback setting. Keep firewall restrictions in force throughout rollback.
