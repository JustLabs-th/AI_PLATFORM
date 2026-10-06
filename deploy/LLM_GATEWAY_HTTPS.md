# Internal LLM HTTPS gateway

Deployed with explicit user authorization on 2026-10-06 for the SRT Agents Phase 3 pilot.
The shared gateway on `jmadmin@192.168.100.9` serves `https://llm.dxfa.srt/v1` and
forwards to the existing company llama.cpp worker at `192.168.100.26:8080`.
Existing AI/Backend/IAM server blocks are preserved in `nginx.gateway.prod.conf`.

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
