# Authentication login proxy ? 2026-10-21

Public endpoint: `POST https://backend.digitaltransformation-fa.srt/auth/api/login`.
Upstream: `POST http://192.168.75.16:8001/api/login`.

An exact Nginx location forwards the request body, content type and query arguments
to the upstream login route. TLS uses the existing backend domain certificate on
gateway `.9`. The existing network allowlist remains in effect. This login endpoint
does not go through Threadline's API-key exchange. Upstream status/body are passed
through; no frontend login integration or new user credentials were added.

Gateway access logging and proxy caching are disabled for this exact route. The
upstream Host uses its own address; forwarded host/protocol and actual client IP are
provided separately. A client-supplied X-Access-Token is cleared.

The temporary `.11` compatibility listener has the same route because frontend `.6`
still has the previous backend hosts mapping and is unreachable over SSH.
See [backend gateway cutover](BACKEND_GATEWAY_CUTOVER.md) for that outstanding host.

Validation: Nginx candidate/live checks passed. An empty JSON POST returned HTTP 400
through `.9` and `.11`, matching the direct upstream's type/title/status/errors fields.
Each request has its own traceId, so full response bodies are not byte-identical.
No actual credentials were used and successful authentication/token issuance was not
exercised. Backend and AI API health remained HTTP 200.

Backups:
- `.9`: `/home/jmadmin/gateway/nginx/nginx.conf.bak-auth-login-20261021T035717Z`
- `.11`: `/home/jmadmin/domain-tls/nginx.conf.bak-auth-login-20261021T040002Z`

Rollback only the reviewed login location or restore the appropriate backup contents
into the mounted file inode, validate Nginx, then reload. Preserve later config changes.
