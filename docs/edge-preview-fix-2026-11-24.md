# Eight-camera preview fix: Edge 1268F6J, 2026-11-24

Status: source and isolated Jetson verification complete; **not installed in the running
service**. This is an unsigned one-device candidate, not a published release. The source
manifest remains unreleased; Go candidate version: `1.9.52-preview-fix-20261124`.

## Causes and changes

- Local dashboard opened one SSE connection per camera plus HTTP POST requests for answer/ICE.
  The browser held six HTTP connections; six sessions started at 10:21:29 device time, several
  never received answers and one waited until 10:25:12. This is consistent with HTTP/1 browser
  connection starvation. `/live` and `/display` now use one same-origin WebSocket per page at
  `/api/live/socket`, with keyed previews, bounded messages, heartbeat and connection-owned
  cleanup/signalling. Existing SSE/POST routes remain compatible. Media still goes directly
  from native to browser. `live` requires a presented/decoded frame, with a 20s initial-frame
  deadline, 10s stall deadline and cleanup before retry.
- Native signal closures held strong references to their own `webrtcbin`, creating an ownership
  cycle that leaked ICE/file descriptors on stop. Eight synthetic cameras reproduce descriptor
  exhaustion, NvVIC/buffer-transform errors and native SIGSEGV/SIGTRAP. Contexts now use
  `GWeakRef`; asynchronous offer promises own independent contexts so a removed signal closure
  cannot invalidate them. Stats temporarily acquire a strong reference only during use.
- The test receiver also disconnects its bound-method signal/probe callbacks on stop, preventing
  a receiver leak from corrupting the result. No inference cadence, model, OSD or camera config
  changed. No physical camera gets a second acquisition owner.

## Evidence

Hardware: existing Orin NX 16GB / JetPack 6.2 / DeepStream 7.1 at `.81.230`. Fixtures run in a
separate native process against loopback synthetic RTSP. The operator added `edge` to
`systemd-journal` and `render`; production Agent/native run as root.

```bash
python3 /tmp/tianyan-preview-20261124/verify_preview_join.py \
  --runtime "$RUNTIME" --codec h265 --cameras 8 --viewers 1 --cycles 6
```

| Check | Result |
|---|---|
| Original native, same cleaned-up receiver | FAIL after two completed rounds; idle fds `273,516,724`; active fds `718,928`; ten transform errors; SIGSEGV `-11` |
| Fixed native, eight H.265 cameras, six rounds | PASS; 48 transcodes, eight upstreams throughout; idle fds `273,308,308,308,308,308`; zero growth after warm-up, zero transform errors, exit 0 |
| H.264 shared decode, two cameras/two viewers each, three rounds | PASS; idle fds `81,116,116`, zero transform errors |
| H.264 passthrough, two viewers/two rounds | PASS; idle fds `13,13`, no preview transcode |
| Native lifetime/pose-parser/fatal-error/measure self-tests | PASS |
| Go eight-session socket answers, disconnect cleanup, cross-origin rejection | PASS on Windows and Jetson Linux arm64 test binary |
| Shipped JS transport/liveness tests | PASS: `node --test edge-agent/tools/local_live_socket_test.cjs` |
| Go vet/build/module checksum verification | PASS |
| Full Go suite | Existing failure `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk`: September fixed-date fixture, constructor restores using the real clock. All other tests pass with that test skipped |
| Race detector | Not run: Windows has CGO disabled/no compiler; Jetson has no Go toolchain |

JS transport tests use mocked browser APIs. No browser is connected to the automation plugin;
actual installed-page acceptance is pending. Synthetic tests do not establish real pose accuracy,
camera-to-browser latency, inference capacity or long-duration stability. This native build has
no MVS SDK; GigE/MVS hardware is unverified.

## Staged candidate and paired rollback

Local: `artifacts/edge-preview-fix-20261124/`. Remote: `/tmp/tianyan-preview-20261124/`.

| Remote artifact | SHA-256 |
|---|---|
| `edge-agent-linux-arm64` | `a4ab7656768066ee3ca4d4447a3998fc4288af44dc53561d223699495ed1f3c6` |
| `build/ai-edge-ingest-manager` | `b995057e3c40a2e65cb99a356a400e0330de9693853467a099d5f5a9afa6d811` |

Only after explicit approval of a brief interruption to all eight cameras:

```bash
sudo bash /tmp/tianyan-preview-20261124/install-edge-preview-fix.sh \
  /tmp/tianyan-preview-20261124/edge-agent-linux-arm64 \
  a4ab7656768066ee3ca4d4447a3998fc4288af44dc53561d223699495ed1f3c6 \
  /tmp/tianyan-preview-20261124/build/ai-edge-ingest-manager \
  b995057e3c40a2e65cb99a356a400e0330de9693853467a099d5f5a9afa6d811
```

The script checks checksums/architecture/libraries/self-tests, backs up both executables under
`/var/lib/edge-agent/preview-fix-backups/`, stops the service, replaces both files atomically
per file and starts once. Failure to recover the original streaming-camera count or hold both
process identities stable for 30s restores the old pair. It prints an explicit paired rollback
command. This verifies acquisition, not browser media. Installer is syntax-checked only.

After install: refresh `/display`, verify eight real videos and current pose metadata, repeat
open/close while watching descriptors/journal, then soak. Do not close the incident or publish
a release until that acceptance passes.
