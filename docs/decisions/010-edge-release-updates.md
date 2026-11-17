# ADR 010: Signed Edge releases and outbound update requests

Status: Accepted for implementation, 2026-11-11. Production rollout is separate.

An Edge release is one signed gzip/tar archive containing a manifest, Go Agent,
and native ingest manager. Version, architecture, runtime fingerprint and both
file hashes are inside the signed archive. Ed25519 signs its raw SHA-256 digest.
The signing key stays offline; the public key is configured on the API and
compiled into bootstrap Agent builds. No private key is provisioned to servers
or devices. Existing private MinIO storage holds immutable, digest-addressed
artifacts. Only a System Admin can publish releases or request updates.

Manual "Update now" and opt-in "Auto when idle" create persisted update requests.
Both use the same outbound heartbeat delivery and device installer. Manual is
the default. Auto never interrupts an active Workflow; both modes defer while
preview, deployment transitions, or unhealthy/reconnecting ingest are present.
Manual updates may restart a stable running Workflow, with confirmation in UI.
No project-wide hardware policy is introduced.

Requests are scoped to one Edge and one immutable release. Reports are accepted
only from that authenticated Edge, with a matching request/version. Audit rows
record publication, policy changes, requests and state transitions without
credentials or artifact URLs. A failed automatic target is not retried forever;
an administrator can issue a new manual request. Downgrades require an explicit
admin request and are never selected automatically.

Only devices advertising the bundle-updater capability, matching signing-key
identity and a ready systemd guard receive update offers. Older 1.9.40/1.9.41
binary-only updaters must never be offered a tar archive. They require one manual
bootstrap of the signed Agent, native binary, independent guard and service unit.

The Agent stages and verifies both files before modifying installed paths. A
persisted recovery record and independent systemd guard restore both previous
binaries after an interrupted install or repeated failed starts. Device-local
verification requires stable Agent/native operation; WAN/backend availability
and camera-network outages do not invalidate a good release. Existing identity,
camera configuration, model caches, desired deployments, Events and spool are
preserved. This is not a platform migration or a registry-push mechanism.

Providers deploy before consumers: forward migration/API, then manually
bootstrapped compatible devices, then frontend controls/opt-in canary policy.
No production migration, restart or rollout is authorized by implementing this ADR.
