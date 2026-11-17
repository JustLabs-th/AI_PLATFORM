# Edge Agent 1.9.41: Workflow camera preview

Platform manifest: 0.1.63. Installed on 192.168.76.97 on 2026-11-11 at 12:33
(Asia/Bangkok). Agent/native hashes match the verified bundle. Real local preview
decodes frames successfully; frontend Camera node confirmation remains pending.

## Behavior

A new H.264 preview parser joining an encoded stream between keyframes can
receive no usable media until fresh SPS/PPS and an IDR arrive. Long camera GOPs
can exceed the Camera node's 20-second frame deadline despite completed ICE.

When a Workflow decoder already exists, preview now uses that shared decoded
feed and one shared, bounded-GOP H.264 preview encoder. It does not open another
RTSP connection or another decoder. The encoder is released when the last viewer
leaves. On Orin Nano this uses x264 and adds CPU work only while viewing.

H.264 cameras without an existing decoder retain passthrough; long-GOP startup
for that path is not fixed by this release. H.265/MVS preview ownership and all
HTTP/NDJSON contract versions remain unchanged. No frontend timeout was raised.

## Verification

On the ASUS Orin Nano 8 GB / DeepStream 7.1 Jetson at 192.168.76.97:

- Installed pre-fix runtime fails the long-GOP test with completed ICE and
  zero decoded frames at 20 seconds.
- Candidate native runtime builds on-device; optional MVS SDK is absent.
- Two simultaneous viewers, two cycles: warmed H.264 long-GOP first frames
  in approximately 2.0 seconds and 0.26 seconds; both viewers decode frames.
- H.264 passthrough and H.265 also pass two-viewer/two-cycle checks.
- Every case retains exactly one upstream RTSP connection. Transcode cases
  create one encoder per cycle, shared by both viewers. Passthrough creates none.
- Candidate runtimes exit normally after these checks. The user subsequently ran
  the staged installer: the service restarted at 12:33:11 and has zero restarts
  since startup. Both installed binary hashes match the bundle. Camera and Workflow
  are streaming/running, and an independent real local-preview check passes with
  10 decoded frames and first frame in 1.56 seconds.
- `go vet ./...` and ARM64 Agent build pass. Full `go test ./...` fails the
  unchanged `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk`: its fixed
  2026-09-29 fixture is loaded using the real clock before injecting the test
  clock, so retained Events are discarded on the current date. All remaining
  Go tests pass with that one test explicitly skipped. It is not repaired here.
- Update helper syntax and isolated success/preview-failure rollback checks pass;
  the rollback restores both binaries. Bundle SHA-256 checks pass on the Edge.

The real camera reports H.264, 10 FPS and a running Workflow, but its exact GOP
has not been measured. The original incident reproduces without backend/frontend;
the synthetic test establishes a concrete native failure mechanism and its fix,
the subsequent real-camera preview check confirms media delivery after installation.
No connected browser was available for Camera node verification.

## Install and rollback

Both binaries must be updated: replacing only the Go Agent does not install the
native fix. The staged bundle is `/home/edge/edge-update-1.9.41` on the target.
The native binary was built for this JetPack/DeepStream environment; do not
treat it as a portable Linux ARM64 executable.

```powershell
ssh -t edge@192.168.76.97 "sudo bash /home/edge/edge-update-1.9.41/install.sh order-cam1"
```

The helper verifies checksums, saves both previous binaries under a private
timestamped `/var/lib/edge-agent/backups/preview-1.9.41-*` directory, restarts the
Agent with both candidates, waits for runtime/configuration readiness, and requires 10 decoded
frames through the local shared WebRTC API. A failed check restores both previous
binaries and starts the previous service. It does not edit credentials or device
configuration. Running it interrupts and then reconciles the active Workflow.

For an idle Edge, preview itself creates the shared ingest source, so readiness
does not require a pre-existing streaming Workflow. `--skip-preview` as the second
argument explicitly skips the frame check when a camera is already unavailable
before upgrading; the success output then states that media remains unverified.
The default still rolls back both binaries on a failed frame check.

On 2026-11-11 the bundle was also installed by the user on 192.168.81.230;
both installed binary hashes match and the service is active with zero restarts.
It has the same ASUS Orin Nano model and L4T 36.4.4; candidate dependencies resolve,
MVS linking is unchanged (absent), and native self-tests pass there. Its pre-update
`test-cam` preview fails intermittently and no Workflow is running. A subsequent
test decodes ten frames but takes 18.33s to first frame. ARP capture proves a
duplicate camera-NIC address; the selected move to .1.220 is pending execution.
See `edge-camera-lan-81-230-2026-11-11.md` for evidence and remediation.
Isolated installer checks cover default success, default rollback on preview
failure, and the explicit skip path.

After installation, verify the real Camera node in the frontend. The manifest
remains `released: false`; no registry push, fleet rollout or release publication
was performed. Like 1.9.40, this Agent build has no injected update signing key,
so automatic self-update remains disabled. Checksums accompany the Agent,
native executable and complete update archive under `artifacts/`.
