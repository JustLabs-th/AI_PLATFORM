# Internal LLM HTTPS gateway

Deployed with explicit user authorization on 2026-10-06 for the SRT Agents Phase 3 pilot.
The shared gateway on `jmadmin@192.168.100.9` serves `https://llm.dxfa.srt/v1`.
Existing AI/Backend/IAM server blocks are preserved in `nginx.gateway.prod.conf`.

**2026-10-27 — repointed to Bifrost, no longer a direct route to llama.cpp.** `location /v1/`
now proxies to an LLM gateway (Bifrost) on `192.168.100.13` (`proxy_pass https://192.168.100.13;
proxy_ssl_verify off;` — that host's own TLS is a self-signed internal cert, separate from this
leaf) instead of straight to `192.168.100.26:8080`. Bifrost enforces a per-caller virtual key,
rate limits, and a request log retention/content policy; the raw llama.cpp key this doc originally
authenticated with no longer reaches anything (`.13`'s firewall accepts port 443 from `192.168.100.9`
only). Callers now need a **Bifrost virtual key** (not a llama.cpp key) and the model name must
carry the provider prefix, e.g. `llama/qwen3.8-27b` (was `qwen3.8-27b`). `ai-service`'s
`LOGIC_GENERATOR_*` config was updated to match — see `ai-service/.env.example`. Backup of the
pre-change `nginx.conf`: `nginx.conf.bak-llm-route-to-bifrost-20261026T095217Z` on `.9`. Verified:
auth errors behave correctly, a real chat completion returns 200, and streaming returns chunks,
through `.9` -> `.13` -> Bifrost -> llama.cpp end to end. Verified from `192.168.100.5` (`ai-service`'s own host) too: it already resolved `llm.dxfa.srt`
and trusted the Root CA (both come from `deploy/cert/install-cert-linux.sh`, already applied
there). Deployed 2026-10-27: `ai-service:1.10.32-migrate-fix` container on `.5` recreated with the
new `LOGIC_GENERATOR_*` values (backup: `~/.env.bak-1.10.32-llm-gateway-20261027T015217Z` on `.5`);
a real chat completion from `.5` through the full path (`.5 -> llm.dxfa.srt -> .9 -> .13 -> Bifrost
-> llama.cpp`) returned HTTP 200 with usage stats.

## Certificate and client trust

The existing SRT AI Platform Root CA issued a separate RSA-3072/SHA-256 leaf with
SAN `DNS:llm.dxfa.srt`, expiring 2029-01-08 06:37:25 UTC. Existing certificates are
name-specific, not wildcards. Only the public Root CA was distributed to the client
VM; CA private keys remain on the PKI host. Never commit certificate private keys.
Use `CODEX_CA_CERTIFICATE` for Codex trust, without disabling certificate verification.
The SAN configuration is `cert/llm.dxfa.srt.ext`.

## Deployment and rollback

Live bind-mounted configuration: `/home/jmadmin/gateway/nginx/nginx.conf`.
Leaf certificate/key: `/home/jmadmin/gateway/nginx/certs/llm.dxfa.srt.crt` and
`llm.dxfa.srt.key` (permissions 644/600). Container: `gateway-nginx-1`.
Original configuration backup: `nginx.conf.bak-llm-20261006` in the same directory.
A second `nginx.conf.bak-llm-buffering-20261006` preserves the intermediate configuration.

The candidate passed isolated `nginx -t`, then live `docker exec gateway-nginx-1
nginx -t` before reload. Preserve the live file inode when changing it: its file
bind mount must continue to see the same inode. Rollback by writing the original
backup contents into the live file, validating and reloading. Do not replace or
rename the bind-mounted live file. Further remote reloads require user authorization
under the AI_PLATFORM deployment rules.

## Verified behavior and remaining operations

Authenticated model discovery and native Codex Responses streaming work with CA
verification; anonymous `/v1/models` returns 401. The inherited company IP allowlist
still applies. LLM access logging, caching and response buffering are disabled;
request buffering remains enabled. Prompt bodies and authorization headers must
never enter diagnostic logs.

The Linux pilot VM `192.168.100.13` currently uses a hosts entry mapping
`llm.dxfa.srt` to `192.168.100.9`. Central internal DNS is still pending.
The gateway-to-worker hop is internal HTTP: client TLS does not provide end-to-end
encryption to inference. Backend TLS, inference logging and retention controls need
separate operational qualification. This is not an AI_PLATFORM application release.
Evaluation evidence resides in the SRT Agents `docs/PHASE_3_EVALUATION.md`.
