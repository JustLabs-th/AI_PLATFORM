# Signed Edge Agent updates

Candidate: platform 0.1.64, Edge 1.9.42, AI Service 0.1.21, frontend 0.1.28.
Implementation is present; this document does not authorize production deployment.
Devices `.76.97` and `.81.230` still run 1.9.41.

## Behavior

Only System Admin can publish releases, change a device update policy or request
an update in Admin > Edge Registry > Edge updates. Manual is the default policy.
`auto_idle` selects the numerically newest compatible signed release, only after
explicit per-device opt-in. A failed target is not automatically retried; a new
manual request is an explicit retry. One active job per Edge is enforced in SQL.
Downgrades require a separate explicit checkbox.
Policy changes govern future jobs; an existing request continues. Switching to
manual while a job is active asks for confirmation of this behavior. Job
cancellation is not implemented in this candidate.

The Edge downloads over HTTPS using a five-minute private-object URL. The Agent
verifies an Ed25519 signature over the archive SHA-256 and checks signed hashes
for both executables. Archives contain exactly `manifest.json` first,
`edge-agent` and `ai-edge-ingest-manager`; links, extra paths and duplicates fail.
The signed manifest matches version, ARM64 architecture and the exact configured
`DEEPSTREAM_RUNTIME_FINGERPRINT`.

Both update modes defer active preview, deployment transitions and unhealthy or
reconnecting ingest. Auto additionally defers any active Workflow. Manual updates
can restart stable running Workflows after the UI confirmation. Media stays local.
An independent root-owned systemd guard restores both previous executables after
an interrupted swap or more than three unverified starts. New Agent/native
operation must remain stable for two minutes; five minutes without native health
triggers rollback. WAN availability is not a verification requirement.

## Trust and offline preparation

The Ed25519 private signing key belongs on the administrator's offline signing
machine, outside the repository, device and backend. It is never uploaded.
Generate it once using the release tool from `ai-service` (paths below are examples):

```powershell
go run ./cmd/edge-release keygen --private-key D:/OfflineKeys/edge-signing.pem --public-key D:/OfflineKeys/edge-signing.pub
```

Retain a protected backup of that private key. The tool refuses to overwrite files.
Set only the base64 **public** key as `EDGE_UPDATE_PUBLIC_KEY` in AI Service and
build the Agent with that same key. Empty backend verification configuration
disables updates. Existing unsigned/binary-only Agents do not receive bundles.
Key rotation requires a separately planned bootstrap; automatic trust rotation is
not implemented.

Build the native ingest executable on the compatible JetPack/DeepStream Jetson
and validate camera/Workflow/preview behavior there first. The build helper checks
ELF64 ARM64 but cannot certify CUDA/library compatibility. On the signing machine:

```powershell
./deploy/build-edge-release.ps1 -NativeBinary D:/Validated/ai-edge-ingest-manager -RuntimeFingerprint EXACT_DEVICE_FINGERPRINT -PublicKeyFile D:/OfflineKeys/edge-signing.pub -PrivateKeyFile D:/OfflineKeys/edge-signing.pem -OutputDirectory D:/Releases/edge-1.9.42
```

The helper reads the Edge version from `platform-version.yaml`, compiles the public
trust anchor, signs the pair and verifies it. Output includes the trusted candidate
Agent, archive, `.sig`, `.sha256`, public key, bootstrap script and independent guard.
Use a fresh output directory. Record the final immutable artifact checksums and
image tags in release metadata before declaring a release; the manifest checksum
is currently null because no production signing identity/artifact is provisioned.
Do not distribute a test-key build as a production release.

## Deployment order and one-time bootstrap

1. Back up the database. Apply forward migration `037_edge_release_updates.sql`
   using the normal migration runner. Deploy AI Service with the public key and a
   trusted HTTPS `S3_PUBLIC_URL`. The gateway upload limit must exceed 257 MiB.
2. Verify unauthorized/project-admin calls cannot publish or request updates;
   verify authenticated admin overview is enabled. Deploy the compatible UI.
3. Deliver the candidate verifier and bootstrap files over a trusted administrator
   channel. The verifier is part of that trust handoff; a verifier and attacker key
   received together do not establish trust. Inspect its SHA-256 against the signed
   release inventory. Ensure Python 3, systemd, default executable paths, and
   `/var/lib/edge-agent` update state are used. Keep console access for acceptance.
4. At an approved maintenance time, explicitly run on the Edge:

```bash
chmod 755 ./edge-agent
sudo bash ./bootstrap-edge-updates.sh ./edge-agent ./edge-bundle-1.9.42.tar.gz ./edge-bundle-1.9.42.tar.gz.sig EXACT_DEVICE_FINGERPRINT
```

The bootstrap validates the signature, all file hashes, fingerprint, version and
that its verifier is the exact signed Agent before stopping the service. It backs
up the old unit, installs the guard, enables required `ExecStartPre` and restart
on exit 75, backs up both executables, journals the swap and restarts through the
guard. Configuration, camera credentials, identity/token, Workflow definitions and
Event spool are retained. This script is deliberately a manual root operation;
running it interrupts current Workflows and previews.

5. Confirm Agent/native services stabilize and `update_status` reports the matching
   key ID and `guard_ready=true`. Bootstrap's local request ID has no central job;
   this is expected. Publish archive plus `.sig` through the System Admin panel.
   Test manual update on one spare Edge before enabling `auto_idle` elsewhere.

Acceptance must include active-preview deferral, auto active-Workflow deferral,
manual stable-Workflow restart, invalid signature/fingerprint rejection, normal
camera/preview/Workflow operation, native health failure, crash-loop and power-loss
pair rollback. The isolated Linux guard and Go tests validate files/protocols;
they do not substitute for Jetson systemd/native acceptance.

## API and retained state

- `POST /v1/admin/edge-releases`: authenticated System Admin multipart `bundle`
  plus base64 `signature`; upload capped at 256 MiB plus multipart overhead.
- `GET /v1/admin/edge-releases`: immutable release inventory.
- `GET /v1/admin/edges/{edge_key}/updates`: readiness, policy, running version and
  latest 50 jobs.
- `PUT /v1/admin/edges/{edge_key}/update-policy`: `mode=manual|auto_idle`.
- `POST /v1/admin/edges/{edge_key}/updates`: `release_id`, `allow_downgrade`.

Authenticated heartbeat `update_status` carries bounded state/error codes. Only
`edge_update_bundle_v1` devices with matching key, fingerprint, architecture and
guard receive `agent_update.format=edge-bundle-v1`. Old heartbeat contracts remain
valid. Reports are scoped by authenticated Edge, request ID and target version;
terminal results cannot be rewritten. SQL stores release/policy/job/audit records
separately from the existing Edge registry table.

Device journal: `/var/lib/edge-agent/bundle-update.json`; rollback pair:
`/var/lib/edge-agent/update-backups/<request_id>/`. Backups are retained for operator
inspection; automated retention/garbage collection and pending-job cancellation
are not implemented. Do not remove a backup referenced by an unverified journal.
Successful publication may leave an unreferenced digest object after a DB conflict;
never delete it without checking references. Logs/history exclude download URLs,
tokens, camera credentials and signing private keys.

## Verification record

- PostgreSQL 16 isolated schema: migration reapplied safely, default/manual policy,
  eight concurrent requests produce one active job, cross-device/wrong-version
  reports ignored, terminal result immutable, auto failed-target retry refused,
  audit records verified.
- Real Linux guard on temporary paths: interrupted install, crash loop, missing
  backup, invalid journal, successful pair retained (five tests).
- Signed bundle contract and CLI: signatures/hash tampering, malformed entries,
  version comparison, ARM64 signed packaging and immutable output.
- Agent: signed staging rejection, paired install/partial failure restoration,
  preview/Workflow/transition/ingest safety gates.
- Frontend: production build, TypeScript, scoped ESLint and 60 unit tests pass.
- Jetson updater/bootstrap/rollback and authenticated browser flow: pending.
- Existing fixed-date Event retention test is excluded from broad Agent validation;
  it fails with the current November date independently of this change.
