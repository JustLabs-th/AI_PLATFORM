# Backend domain through the shared gateway ? 2026-10-21

## Current route

`https://backend.digitaltransformation-fa.srt` resolves to `192.168.100.9` and the
existing gateway forwards HTTP to `192.168.100.11:7310` (Threadline).
The same backend server block accepts the previous `backend.dxfa.srt` name.
Existing gateway routing, API-key exchange rules and source-IP handling are preserved.

TLS terminates on `.9`. The current public certificate
`E:\Projects\cert\backend.digitaltransformation-fa.srt.crt` uses the existing
`/home/jmadmin/gateway/nginx/certs/backend.dxfa.srt.key`; no private keys were moved.
It is signed by the same Root CA and covers the new name, backend.dxfa.srt,
iam.dxfa.srt and IP `.9`. Expires 2029-01-02 06:22:02 UTC.
The previous direct-host public certificate is retained under
`E:\Projects\cert\legacy\backend.digitaltransformation-fa.srt.direct-20261021.crt`.
The active shared inventory contains 17 public certificates including archives.

Additional exact login route: `/auth/api/login` forwards to
`http://192.168.75.16:8001/api/login` on both current ingresses. See
[login proxy](AUTH_LOGIN_PROXY.md).

## Rollout and remaining host

Hosts helpers and the administrator Windows hosts file now map the backend service
name to `.9`. Linux hosts `.4`, `.5`, `.7`, `.9`, `.11`, `.13`, `.24` and Worker `.25`
also have the new mapping, with per-host backups in migration-status.json.
Frontend `.6` timed out over SSH directly and through ProxyJump `.9`; its previous
mapping to `.11` was not changed. Shared central DNS has not been changed.

The existing `backend-domain-tls` listener on `.11` is retained as compatibility for
that remaining host. It uses the unchanged direct-host certificate/private key already
installed there. It can be retired after `.6` and any other old clients use `.9`.
Do not deploy the new shared gateway certificate against the old `.11` leaf key:
these are different key pairs; use the archived direct certificate for rollback there.
The primary backend service itself continues running on `:7310`.

## Validation

- Isolated candidate and live Nginx configuration validation passed.
- Existing gateway backend key matches the newly issued certificate; original CA signature checked.
- New backend name through `.9`: health and the current Threadline read API returned 200.
- Old backend domain and AI gateway health returned 200 after reload.
- HTTP request to the new host redirects to the matching HTTPS URL.
- Normal Windows hostname resolution returns `.9`; HTTPS returned 200, peer `.9`,
  Windows TLS verification result 0 using the previously installed Root CA.
- Existing Git/Registry new/old names, catalog/digest and backend compatibility checks passed.
- Authenticated API-key exchange was not exercised; the existing API read behavior is unchanged.

## Rollback

Gateway backup:
`/home/jmadmin/gateway/nginx/nginx.conf.bak-backend-gateway-20261021T034554Z`.
Restore its contents into the existing file inode, run live `nginx -t`, then reload.
Do not atomically replace the file while it is bind-mounted. The previous certificate
and key paths remain present. The new public certificate may be retained for review.

Hosts backups for this cutover are recorded under `backend_gateway_hosts` in
`E:\Projects\cert\migration-status.json`; review later edits before restoring.
The Windows helper made a timestamped `.tianyan-*.bak`. To switch a client back,
restore only the reviewed backend mapping to `.11` while its compatibility listener runs.

## Finish the remaining host

Once SSH on `.6` is available, update only its backend service hosts entry to `.9`,
verify resolution/HTTPS and then stop the separate `.11` TLS service if no clients
remain on it. Keep Threadline and the other `.11` application containers running.
