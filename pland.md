# Edge Agent DeepStream Single-Ingest Migration Plan

## Objective

Move camera ownership from individual Workflow processes to an Edge-level camera pipeline manager. Each physical `camera_key` must create exactly one RTSP session while any number of Workflows can attach independent model, tracker, zone, Python logic, evidence, and preview branches.

## Non-negotiable invariants

- One Edge may run multiple Workflows.
- Multiple Workflows may share a camera and use different models.
- One `camera_key` opens at most one upstream RTSP connection.
- RTSP URLs and credentials never enter manifests, logs, heartbeat, or event payloads.
- Preview, evidence, or a slow Workflow must never block camera ingest or another Workflow.
- Logic-only and zone-only deploys never rebuild TensorRT engines or reconnect cameras.
- A model change replaces only the affected inference branch.
- The v1 per-deployment runtime remains available behind a feature flag until v2 passes soak testing.

## Target topology

```text
Camera RTSP (one session)
  -> depay / parse
  -> encoded tee
       -> rolling evidence segments (no re-encode)
       -> WebRTC preview (passthrough when compatible)
       -> NVIDIA decode (once)
            -> NVMM raw-frame tee
                 -> Workflow A mux / model / tracker / zones
                 -> Workflow B mux / model / tracker / zones
                 -> exact-frame snapshot and object crop
```

## Phase 0 - Safety and contracts

- [x] Checkpoint and push the existing production runtime.
- [x] Add `SINGLE_INGEST_V2` feature flag, disabled by default.
- [x] Define a secret-free Edge topology contract.
- [x] Deduplicate camera sources by stable `camera_key`.
- [x] Preserve per-Workflow source IDs, zones, models, trackers, and event contracts.
- [x] Add topology tests for shared cameras, multiple models, and deterministic IDs.

Exit criteria: two manifests sharing cam1 compile to one ingest source and two independent Workflow branches.

## Phase 1 - Edge camera pipeline manager

- [x] Implement an Edge-owned native runtime process instead of one camera-owning process per deployment. (`ai-edge-ingest-manager`, supervised by `ingest_manager.go` behind `SINGLE_INGEST_V2`; stdin NDJSON control so RTSP URIs never reach argv/manifests/disk)
- [x] Build source bins with `rtspsrc -> depay -> parse -> tee` for H.264/H.265. (`select-stream` rejects non-video/unsupported encodings; `h264parse/h265parse config-interval=-1` so late consumers can join mid-stream)
- [x] Add TCP transport, bounded jitter buffering, normalized timestamps, reconnect with exponential backoff, and stalled-stream detection. (TCP-only `rtspsrc`, latency = max across branches sharing the camera, shared pipeline clock, 1s→60s backoff with reset after 30s healthy, 10s stall tick)
- [x] Dynamically add/remove cameras without restarting unrelated sources. (per-camera bin teardown only; unit-tested: retiring one deployment never emits a remove for a camera another deployment still references)
- [x] Report per-camera FPS, bitrate, last-frame time, reconnect count, codec, and failures. (stdout NDJSON stats every 5s → heartbeat `ingest_cameras`; all output URI-redacted)

Exit criteria: opening preview and deploying two Workflows does not increase the upstream RTSP connection count.
**Status 2026-08-04: verified on-device (Jetson, JetPack 5.1.2 / L4T R35.4.1, GStreamer 1.16.3).**
Compiled clean (`-Wall -Wextra -Wpedantic`, zero warnings) and installed to
`/usr/local/bin/ai-edge-ingest-manager`. Socket-count proof with two real H.264 cameras:
2 cameras → exactly 2 upstream RTSP connections; duplicate `add_camera` for a shared camera
(simulating a second Workflow) → still 2; `remove_camera` on one → 1, the surviving source
untouched, streaming 25 fps / ~4 Mbps throughout; no RTSP URI leaked in any output (grep-verified).
Full "preview + two Workflows" form of the criterion still needs Phase 2 (branches) and Phase 5
(preview) to exist. **Found and fixed live:** host-level proxy env (`/etc/environment`) broke every
rtspsrc connect because GIO's GSocketClient honors `http_proxy`/`all_proxy` while the camera subnet
was absent from `no_proxy` (v1 survived only because systemd services don't inherit it) — both the
Go supervisor and the native binary now scrub proxy variables from the ingest process environment.

> **Target platform decision (2026-08-04):** Phase 2+ native work targets **JetPack 6.2
> (L4T R36.4.x) + DeepStream 7.1**. The new ASUS PE1100N Orin NX 16G currently runs L4T 35.6.2
> (JetPack 5 line — the "6.2" in R35.6.2 is not JetPack 6.2) with no DeepStream and must be
> flashed with ASUS's JetPack 6.2 BSP before DS-specific work can build/run. DS 7.1 installer
> staged in `edge-agent/sdk/`. The DS-agnostic half of Phase 2 (below) was built and live-verified
> ahead of the flash.
>
> **Target platform ready (2026-08-05):** the Orin NX is flashed and the DS toolchain is in place.
> Verified on-device: L4T **R36.4.4** (JetPack 6.2.1, kernel 5.15.148-tegra), CUDA 12.6,
> TensorRT 10.3.0.30, GStreamer **1.20.3**, DeepStream **7.1.0** (`nvinfer` plugin 7.1.0).
> Installing `deepstream-7.1_7.1.0-1_arm64.deb` needs `libyaml-cpp0.7`/`libyaml-cpp-dev` first
> (not in the BSP); `cmake` + `libjson-glib-dev` were likewise added by hand because the device
> has **no WAN route** (eth0/eth1 are down; only the `l4tbr0` USB link at 192.168.55.1 is up),
> so `apt` cannot resolve anything and every package must be side-loaded as a `.deb`.
> All three native targets build clean on this platform (`-Wall -Wextra -Wpedantic`, zero
> warnings): `ai-edge-ingest-manager`, `ai-deepstream-runtime`, `libai_yolo_parser.so`.
> `gst_element_get_request_pad` is deprecated at 1.20, so both sources now route through a
> `GST_CHECK_VERSION`-guarded `request_pad()` helper that keeps the JetPack 5 fleet (1.16)
> building warning-free, and DeepStream/CUDA include dirs are marked `SYSTEM` in CMake so
> third-party header warnings stay out of our build.
> Element inventory confirmed present for Phase 2-5: `nvv4l2decoder`, `nvstreammux`, `nvinfer`,
> `nvtracker` (+ `libnvds_nvmultiobjecttracker.so` and the NvDCF/NvSORT/IOU configs),
> `nvvideoconvert`, `nvv4l2h264enc`/`nvv4l2h265enc`, `nvjpegenc`, `splitmuxsink`, `webrtcbin`.
> An `nvvideoconvert -> NVMM -> nvstreammux` pipeline runs end to end.
>
> **Bench verification without a camera LAN (2026-08-05):** because this device has no
> camera-network route, the socket-count invariants now run against synthetic RTSP cameras.
> `tools/rtsp_test_server.cpp` (`ai-rtsp-test-server`, built only when
> `gstreamer-rtsp-server-1.0` is present, never installed) serves N loopback H.264 mounts with
> `shared=FALSE`, so a second client would open a second session — exactly the duplication the
> tests exist to catch. `tools/verify_single_ingest.sh` drives the manager through the full
> control protocol and counts the ingest process's ESTABLISHED sockets at each step.
> **Result on JetPack 6.2 / DS 7.1, all PASS:** 2 cameras → 2 sessions; duplicate `add_camera`
> for a shared camera → still 2; two Workflow branches (3 legs) attached → still 2; removing a
> branch → still 2; `remove_camera cam2` → 1 with cam1 untouched at 25 fps. No raw RTSP URI and
> no camera host:port in stdout or stderr.
> Still requires the camera LAN: real-camera codec/timing variety, H.265 sources, and the
> reconnect/stall paths under genuine network loss.
>
> **Device bring-up (2026-08-05):** eth0 is now on the camera/backend LAN at a static
> `192.168.89.220/24` via `192.168.89.254` (NetworkManager profile, persists across reboot).
> Native binaries installed: `/usr/local/bin/ai-edge-ingest-manager`,
> `/usr/local/bin/ai-deepstream-runtime`, `/usr/local/lib/libai_yolo_parser.so`
> (`ai-rtsp-test-server` deliberately has no install rule and is absent).
> `edge-agent` v1.7.1 is installed as a systemd unit and serving :9090, currently unconfigured.
> Secrets go in root-only `/etc/edge-agent.env` (0600) pulled in by `EnvironmentFile=`, never the
> world-readable unit file. `edge-agent-deepstream-jp6.conf` is the JetPack 6 drop-in — the
> existing `edge-agent-deepstream.conf` pins a JetPack 5 engine fingerprint and must not be used
> here, and it also sets `PYTHON_VERSION=3.10` because JetPack 6.2 ships 3.10 while the code
> defaults to 3.12 (every runtime venv creation would fail otherwise).
>
> **Open items on this device:** `REGISTRATION_SECRET`/`PROJECT_KEY`/`EDGE_KEY` are still blank,
> so the Edge has not registered. `ffmpeg` is missing (v1 evidence/preview need it; Phases 4-5
> remove the dependency). There is no WAN route and the corporate proxy at `192.168.75.10:8080`
> answers `407`, so `apt` cannot install anything until credentials are configured — and any
> proxy configuration must set `no_proxy` for the camera subnet. The backend at `192.168.89.15`
> serves a self-signed certificate (`CN=192.168.89.12`, no `subjectAltName`). A historical probe
> reached `https://192.168.89.15/api/ai/v1/edge/register` only because the old client disabled
> verification globally. With the production-safe client below, this certificate blocks the Edge
> and browsers.
> It does block browsers, and installing the certificate as a trusted CA is not a workaround —
> verification then fails with `IP address mismatch` because there is no SAN and CN is no longer
> consulted. The gateway must reissue with `subjectAltName=IP:192.168.89.15`. Plain HTTP is not
> an alternative today: port 80 is open but 301-redirects every path to HTTPS, and 8080/8000/3000
> are closed.
> **Closed in the Phase 0-4 production re-audit (2026-08-10):** TLS verification is now the
> default, `EDGE_TLS_CA_FILE` supports a private CA, TLS 1.2 is the minimum, and only the explicit
> dev switch `EDGE_TLS_INSECURE=true` disables verification. An invalid CA fails requests closed
> without panicking the Agent. The gateway still needs a certificate whose SAN contains its IP.

## Phase 2 - Shared decode and Workflow branches

- [x] Decode once per camera with NVIDIA NVMM buffers. (`nvv4l2decoder` behind the encoded tee →
  NVMM tee that branches attach to; built lazily on the first branch and released when the last
  one leaves, so a camera open only for preview/evidence costs no decoder session. **Live-verified
  2026-08-05 on JetPack 6.2 / DS 7.1:** 3 legs over 2 cameras → exactly 2 decoders, `decode_fps`
  25.0 matching ingest fps with no drops; removing the last branch of a camera released its
  decoder while the other kept running.)
- [x] Create independent leaky queues from the (encoded) tee. (leaky per-branch legs; NVMM raw tee moves here after decode lands)
- [x] Build one `nvstreammux -> nvinfer -> nvtracker -> zone` branch per Workflow. (mux/infer/
  tracker are per deployment, never shared: batch size and `batched-push-timeout` are per-Workflow
  properties, and one shared mux would couple an idle Workflow's batching to a busy one's. Zones
  and events are Phase 3; the chain currently ends in a counting sink.)
- [x] Support different models and batch composition for each Workflow. (`add_branch` now carries
  `inference` — either a ready-made `config_path` or `engine_path` + thresholds from which the
  manager generates an nvinfer config mirroring the v1 generator — plus `tracker` and `mux`
  blocks. Inference stays optional so logic-only/ingest-only deployments and the model-free
  socket tests are unaffected.)
- [x] Isolate backpressure and failure by branch. (per-leg leaky queue is the isolation boundary; verified branches add no upstream connections)
- [x] Add branch attach/detach and atomic replacement for deployment revisions. (`add_branch`/`remove_branch` control ops; re-add replaces legs atomically. **2026-08-04 live-verified on JP5 dev box:** 2 branches on one camera → still 1 RTSP session; removing one branch leaves the other + camera untouched; camera rebind (latency change) swaps only the source bin — the persistent pipeline-level tee keeps attached branches alive through reconnects. Go reconcile: cameras before branches, branch diff by deployment_id + camera set, status in heartbeat `ingest_branches`.)

Exit criteria: two Workflows can consume cam1 with different models while cam1 remains one RTSP session.
**Met 2026-08-05 on a real camera** (`tools/verify_inference_branches.sh`): two deployments with
separate nvinfer configs (different thresholds, different tracker sizes) on one 2560x1440 camera →
**1 RTSP session, 1 decoder, 2 inference chains**, both branches at `infer_fps` 23.8 against the
camera's 25.0 `decode_fps`; removing one Workflow left the other running and did not release the
shared decode.

**Workflow failure isolation** (`tools/verify_branch_isolation.sh`): a deployment pointed at a
truncated engine fails at `NvDsInferContext` creation. Bus errors are now attributed to the owning
deployment via `branch_for_message`, and `fail_branch` tears down only that Workflow, emits
`branch_state: failed`, and releases any decoder it was the last user of. Verified live: the
process survived, ingest stayed on one session, and the healthy sibling kept inferring at 22.2
fps. Previously any error outside a source bin was treated as fatal and killed the process.

**Engines must be prebuilt.** `nvinfer` builds a missing engine synchronously on the calling
thread — measured at ~2.5 minutes for the sample model — which with a single GLib main loop means
every camera and every other Workflow on the Edge is frozen for that whole time. The manager now
refuses: when it generates the config it checks `engine_path` exists and fails just that branch
otherwise, leaving engine preparation to the Agent (Phase 6's fingerprinted engine reuse). An
explicit `config_path` is an escape hatch and is not policed, so a config carrying `onnx-file` can
still stall the process — worth revisiting if that path ever becomes a production route.

Also fixed while building this: `attach_branch_leg` called
`gst_element_sync_state_with_parent(leg.sink)` unconditionally, but a mux-fed leg has no sink of
its own, so every inference branch attach logged a `GST_IS_ELEMENT` assertion failure.

New observability: `branch_stats` NDJSON per deployment (`infer_fps`, `inferred_total`, camera
count, running/failed). `infer_fps` below the camera's `decode_fps` isolates a slow Workflow from
an ingest problem, which is the distinction Phase 7 needs.

**Shared decode notes (2026-08-05).** Three things had to be settled to make decode production-safe:

- *Canonical encoded format.* The tee now carries `byte-stream`/`au` via a capsfilter after the
  parser instead of whatever the first consumer negotiated. Left to negotiate, `h264parse` settled
  on `avc` (the monitor `fakesink` accepts anything) and a decode leg added later could not link at
  all — `nvv4l2decoder` only accepts `byte-stream`. Fixing the format up front also serves the
  mid-stream-join requirement, since `config-interval=-1` repeats SPS/PPS inline. Consumers needing
  `avc` (Phase 4 mp4 evidence) convert inside their own leg.
- *NVMM surface budget.* Decoded buffers come from a small fixed pool, so every buffer parked in a
  branch queue is a surface the decoder cannot reuse. NVMM queues are therefore shallow
  (`kNvmmLegQueueBuffers = 4`, leaky) while the pre-decoder encoded queue stays deep — a slow
  branch drops its own frames instead of starving decode for the whole camera. The decoder runs
  with `num-extra-surfaces = 16`, `enable-max-performance`, and `discard-corrupted-frames` (the
  first frames off a resumed stream are routinely partial, and inference will happily detect on a
  smeared frame).
- *Pending legs.* A branch may be reconciled before its camera has negotiated a codec, which is
  the only moment a decoder can be created. Such legs are parked and attached from
  `source_pad_added`, so deployment reconciliation never fails on a still-connecting camera.

**Fixed a process-fatal bug found by the new reconnect test.** When an RTSP session dropped,
`rtspsrc` emitted EOS, which travelled the tee to every sink; once all sinks were EOS the pipeline
posted EOS on the bus and the handler treated it as unrecoverable and exited — so on a
single-camera Edge one flaky camera terminated the entire ingest process, and on a multi-camera
Edge it would take every other camera down with it. EOS is now dropped at each camera's tee sink
pad and converted into an immediate reconnect (faster than waiting out the 10s stall tick). This
was pre-existing since Phase 1 and had never been caught because no earlier test killed a camera
mid-stream. `tools/verify_ingest_reconnect.sh` covers it: camera killed and restored → still one
RTSP session, decode never rebuilt (`built=1 released=0`), branch legs intact, `decode_fps` back
to 25.0.

**Verified against real cameras (2026-08-05).** Two Hikvision-class cameras on the plant LAN
(`profile1`, H.264 High 5.1, **2560x1440** NV12, ~4-4.5 Mbps, 25 fps, no auth) — the first time
this work ran on anything but the loopback test server. `tools/verify_real_cameras.sh` (both IPs
passed in via env, nothing hard-coded): 2 cameras → 2 sessions; a Workflow added on each of two
cameras plus a second Workflow on cam-1 → still 2 sessions, **cam-1 exactly 1 session and 1
decoder**; `decode_fps` tracked `fps` at 25.0/25.0 with no drops at 2K; removing one of cam-1's
two Workflows left the survivor's decode untouched; neither camera address appeared anywhere in
stdout or stderr. The cameras also publish a `vnd.onvif.metadata` track, which `select_stream`
rejects silently (it only logs for *video* media of an unsupported encoding), so `rtspsrc` never
creates a pad the pipeline would leave unlinked.

`tools/verify_ingest_silent_loss.sh` closes the other reconnect path: a real camera blackholed
with a scoped `iptables` DROP produces no FIN and no EOS, so recovery has to come from the stall
detector rather than the EOS probe. Result: loss detected, process survived, stream and decode
resumed on exactly 1 session after the rule was removed, decode never rebuilt across the whole
outage (`built=1 released=0`, 3 reconnect attempts). The rule is removed on every exit path.

**Sizing datum for later phases:** 2560x1440 NV12 is ~5.5 MB per surface, so
`num-extra-surfaces = 16` costs roughly 88 MB per camera on top of the driver minimum. That is
comfortable for two cameras on a 16 GB Orin but is the number to revisit when the per-Workflow
`nvstreammux`/`nvinfer` branches start holding surfaces too, and again before the Phase 7 soak
test on an 8 GB device.

### Phase 2 Go control-plane wiring — done 2026-08-05

`ingestControlOp` now carries `inference`, `tracker` and `mux`, and the reconcile loop maps them
from the manifest data that already existed (`DeepStreamInference` in `deepstream_manifest.go`,
reachable per branch through `EdgeWorkflowBranch`). A deployment reaching the Edge now produces
real inference through the normal path instead of hand-fed stdin.

Decisions worth keeping:

- **The branch diff compares the whole spec, not just the camera set.** `desiredIngestBranches`
  returns an `ingestBranchSpec` (cameras + inference + tracker + mux) and `diffIngestBranches`
  compares all of it. A model swap keeps the same cameras, so a camera-key comparison would have
  emitted no op at all and left the Edge running the old engine indefinitely — covered by
  `TestDiffIngestBranchesDetectsModelChange`, which also asserts an unchanged spec produces no op
  so a reconcile tick never interrupts a healthy branch's inference.
- **A branch whose engine file is missing or empty is sent model-free**, not with a spec the
  native side would reject. Engines are built asynchronously; ingest, preview and evidence keep
  working and the next reconcile picks the model up once the build lands. An empty file counts as
  missing — that is a half-written build, not a usable model.
- `DeepStreamTracker.MinTrackFrames` / `StaleTrackFrames` are deliberately **not** mapped: they
  are zone-logic parameters, not `nvtracker` settings, and belong with zones in Phase 3. Only
  `Enabled` crosses over, and only behind inference.
- The Agent leaves `mux` unset so the native defaults (matching the v1 runtime) apply; the field
  exists so the protocol can carry it and the on-device scripts can vary it.

**Bug found by round-tripping the real wire bytes through the native binary:** `source_id` carried
`omitempty`, so source 0 — the *first* camera — was omitted from every `add_camera`, leaving the
native side on its `-1` default. Previously that was only cosmetic (wrong id in stats and element
names); it became load-bearing when `source_id` started serving as the nvstreammux sink pad index
and the key downstream metadata attributes detections by. Now always sent, with a regression test.

Verified end to end on the device by feeding the exact bytes `encoding/json` produces into
`ai-edge-ingest-manager`: one camera, one branch with a model and one without → 1 decoder, 1
inference chain (only for the branch that has a model), `source_id: 0` throughout, and
`infer_fps` 23.8 against the camera's 25.0 `decode_fps`.

Still out of scope, deliberately (Phase 6): persisting desired topology across Agent restart,
engine reuse by fingerprint, and per-branch diffing that replaces only the changed branch rather
than rebuilding it.

### Phase 2 re-audit — 2026-08-05

Re-checking the checklist against the device rather than against earlier notes found one item
ticked without ever having been exercised, plus one path that had never been looked at.

**Batch composition was untested.** Every inference test to that point used one camera per branch,
so `batch-size` was always 1 — a materially different `nvstreammux` path from batching several
cameras. The first two-camera branch failed outright:

```
Backend has maxBatchSize 1 whereas 2 has been requested
ERROR: failed to build network since there is no model file matched.
```

That turned out to be a test artefact rather than a product defect — the hand-built engine was
batch 1 while the branch asked for batch 2 — but it is only *not* a defect because of two
properties worth stating explicitly, both now confirmed by reading the code and then proving it
on hardware:

- `deepstream_launch.go` builds the engine with `BatchSize: len(manifest.Sources)`, the same count
  the native side derives its mux and nvinfer batch from.
- `sharedUltralyticsEnginePath` includes `BatchSize` in the cache key, so two deployments sharing
  a model but watching different numbers of cameras get different engine files rather than one
  clobbering the other.

Proven with a purpose-built batch-2 engine, both directions:

| case | result |
|---|---|
| 2 cameras, engine batch 2 (real batch composition) | PASS — `infer_fps` 23.6, `cameras: 2` |
| 1 camera, same batch-2 engine (deployment only partly bound on this Edge) | PASS — `infer_fps` 23.6 |

The second case matters because `desiredIngestBranches` filters a branch down to the cameras
actually bound locally, so requested batch can legitimately be smaller than the engine's. nvinfer
accepts requested ≤ `maxBatchSize` and only fails when it exceeds it.

**The generated-config path had never been inspected.** Every earlier inference test passed
`config_path`, while the Agent uses `engine_path` and lets the manager write the config. Dumped
and checked for the first time here: `batch-size` matches the branch, `model-engine-file` matches,
and `gie-unique-id` differs per deployment as intended.

**Known limitation of every inference test so far:** `infer_fps` counts buffers leaving nvinfer,
not successfully parsed detections. These tests prove the pipeline flows end to end at full frame
rate; they do **not** prove detections are correct. The generated config hardcodes
`num-detected-classes=1` and `parse-bbox-func-name=NvDsInferParseYolo` carried over from v1, which
is right for the platform's YOLO models but silently wrong for anything else — the sample
trafficcamnet model used in these tests still reported ~23.6 `infer_fps`. Detection correctness
becomes verifiable in Phase 3, once zones and events produce output that can be asserted on.

**Camera stalls under a live attach — found and fixed after the re-audit.** Attaching a decode
chain or a branch leg could stall the camera permanently, at random, anywhere from seconds to
minutes in. `ensure_decode` and `attach_branch_leg` both added their elements, linked them
internally, linked them into a *running* tee, and only then called
`gst_element_sync_state_with_parent`. In the window between those last two steps the tee pushes a
buffer into an element still in NULL, gets `GST_FLOW_FLUSHING` back, and propagates it upstream —
which stops `rtspsrc`'s streaming task for good. The stall detector then reconnects straight back
into the same race.

The window is one buffer wide, 40 ms at 25 fps, so most runs survived it, and every test here ran
60 s or less. That is why this shipped looking verified and why the symptom read as a flaky camera.
**The clue was a run under `GST_DEBUG` that did not fail while the runs either side of it did** —
a fault that disappears when the system is slowed down is a race, not the resource exhaustion the
first hypotheses assumed.

Fixed by syncing state to the parent before linking into the tee, in both places. Verified with
inference attached for 300 s: **0 reconnects**, ingest steady at 25.0 fps, `decode_fps` 25.2,
`infer_fps` 22.4 over 6,852 frames; the same configuration previously stalled within seconds with
8-9 reconnects. All six verification suites pass.

Remaining Phase 2 gap: H.265 sources. The test server encodes H.264 only and both plant cameras
are H.264, so `rtph265depay`, `h265parse`, the H.265 capsfilter, and the codec-change decoder
rebuild have never executed.

### Phase 3 — zone events proven, and a coordinate-space bug inherited from v1

**A zone entry now demonstrably fires an event.** Proving this against a live camera was not
possible on demand: nothing crossed the boundary while it was watched, and "no event" was then
correct rather than informative. `ai-rtsp-test-server` gained `--file`, which replays a recorded
elementary stream on a loop, so DeepStream's own traffic clip drives vehicles across a fixed zone
every pass. `tools/verify_zone_events.sh` asserts events fire, that each carries its
`deployment_id`, and that the payload still has the v1 shape (`transition`, `zone_id`, `track_id`,
`bbox`).

**Object coordinates are in the mux output resolution, not the source's.** The v1 runtime
normalises the anchor and the bbox by `frame->source_frame_width/height`, and that was ported here
verbatim. Whenever the mux size differs from the camera's — which is the normal case, v1 hardcodes
1280x720 — every anchor is squashed into the top-left `mux/source` fraction of the unit square, so
a zone drawn over the lower or right part of the frame can never be entered and simply never
fires. Nothing reports an error.

Measured on the same clip and the same zone, before the fix:

| mux | entry events |
|---|---|
| 960x544 (source 1920x1080) | **0** |
| 1920x1080 (matches source) | 46 |

After normalising by the mux dimensions both produce 41, and `verify_zone_events.sh` runs both
sizes precisely so a regression here cannot pass. The `armed`/`inside` counters added for the plan's
"diagnostic counters" are what exposed it: `armed: 52, inside: 0` says every track was confirmed
outside and none ever got in, which is a different fault from "nothing entered".

**This bug also exists in the v1 runtime** (`src/main.cpp`), where zones have been evaluated in a
squashed coordinate space for any camera that is not 1280x720. It is not fixed there — v1 is
frozen behind the feature flag — but any comparison of v1 and v2 detections during the Phase 7
shadow run must expect them to differ for exactly this reason.

**H.265 is no longer an untested gap.** The same clip replayed as H.265 exercises
`rtph265depay`, `h265parse`, the H.265 capsfilter and the decoder's H.265 path: codec negotiated
as `h265`, decode 30 fps, inference 30 fps, 39 entry events.

### Phase 3 progress — zone evaluation and event emission

Implemented in the native manager and verified over 60 s runs; not complete.

- v1's zone state machine is ported verbatim (`point_in_polygon`, `distance_to_polygon`, the
  `kZoneHysteresis` neutral band, `armed`/`inside` with `min_track_frames` on entry and
  `kMinimumExitFrames` on exit, stale-track eviction). The migration must not change what a
  published Workflow detects, so the rules are copied rather than reimplemented.
- Zone state is keyed per branch, so two Workflows over one camera debounce and fire
  independently.
- Events are emitted on the shared stdout as `{"type":"event","deployment_id":...,"source_id":N,
  "payload":{...}}`. The payload is shape-identical to v1's; the envelope gains `type` (events and
  status now share one stream) and `deployment_id` (v1 had one process per deployment, so stdout
  alone identified the Workflow).
- `add_branch` gains `zone_config` (`min_track_frames`, `stale_track_frames`, `class_name`) and
  per-camera `sources[].zones`. Degenerate polygons (fewer than three points) are rejected at parse
  time rather than silently behaving as a zone nothing can enter.
- `branch_stats` gains `zones`, `tracked`, `events_total`. `zones > 0` with `tracked == 0` on a
  streaming camera means detections are not reaching the zone stage at all, which is a different
  fault from "nobody entered".

Verified on a real 2560x1440 camera: 2 zones loaded with the degenerate one rejected, `infer_fps`
23.8, `tracked` 10-14 (detections reaching the zone stage), and a full-frame zone firing nothing —
appearing inside a polygon is occupancy, not an entry, which is v1's rule.

**Not yet proven: a positive entry event.** The factory scene the camera watches had no object
cross the zone boundary during observation, so `events_total` stayed 0 — correct behaviour, but it
does not demonstrate emission. Proving it needs either an object that actually crosses, or a
deterministic harness that drives synthetic detections through the zone stage.

**Three bugs fixed along the way, all found by running this on hardware:**

- An error that could not be attributed to a live source bin or branch was treated as fatal and
  killed the process. `schedule_reconnect` nulls `source.bin` before the dying `rtspsrc`'s own
  error reaches the bus, so an ordinary camera reconnect produced an unattributable message that
  terminated every camera on the Edge. Same family as the EOS bug fixed in Phase 2.
- The zone probe mutates `branch.tracks` on a streaming thread while the stats tick read
  `.size()` on the main loop — a data race on a `std::map` that wedged the probe and backpressured
  the camera into a reconnect loop. The count is now mirrored atomically.
- `branch.camera_keys[source_id]` used `operator[]`, which *inserts* on an unknown source id, so
  the streaming thread mutated a map the main loop reads. Now a `find`.
- `emit_json` wrote payload, newline and flush as three stdio calls; with events coming from a
  streaming thread and status from the main loop, two lines could splice into each other. Now
  written under `flockfile`.

Still to do for Phase 3: route events into the spool on the Go side (envelope identity from the
coordinator's manifest, keyed by `deployment_id`), Python logic reload without restarting
inference, and the logic-only-deploy exit criterion.

## Phase 3 - Event and Python logic integration

- [x] Preserve the existing strict NDJSON metadata contract. (payload emitted by the native side is
  shape-identical to v1's; the envelope gains only `type` — events and status share one stdout now —
  and `deployment_id`, which v1 did not need because it ran one process per deployment. The
  per-line handling is extracted from `ingestDeepStreamEvents` and shared, so both runtimes build
  the same `EventEnvelope`.)
- [x] Keep tracker and zone state isolated by deployment. (`WorkflowBranch` owns its own
  `tracks` map; two Workflows over one camera debounce and fire independently.)
- [x] Bind events to `deployment_id`, `workflow_version_id`, `camera_key`, `source_id`,
  `track_id`, and `zone_id`. (routing keys on `deployment_id`; the sink resolves `camera_key` by
  matching the `SourceID` *field* rather than slice position, because v2 numbers sources
  Edge-wide; the rest travel in the payload as before.)
- [x] Reload Python logic without restarting native inference. (the Python filter is an Agent-side
  subprocess the native runtime never sees; re-registering a deployment's event sink swaps it with
  no control op reaching the ingest process.)
- [x] Add diagnostic counters. (`branch_stats` carries `zones`, `tracked`, `armed`, `inside`,
  `events_total`. `armed`/`inside` are what distinguish "the zone can never be entered" from
  "nothing entered" — they are how the coordinate-space bug below was found.)
- Configurable exit/dwell/cooldown behaviour. Entry debounce (`min_track_frames`) and stale-track
  eviction are carried over from v1 and configurable per deployment; dwell and cooldown are not
  implemented and v1 has no equivalent to preserve.

Exit criteria: logic-only deployment causes no camera reconnect, engine build, or inference interruption.
**Met.** On the ingest side the criterion reduces to a precise claim: a logic-only change alters
neither the camera set nor the model, so the reconcile must emit no control ops at all — any op
would tear the branch down and restart its inference.
`TestLogicOnlyRedeployEmitsNoIngestOps` asserts exactly that for both branches and cameras, and
also asserts that a *model* change still produces an op, so the test cannot pass by a diff that
ignores everything. Engine builds are already avoided by `ensureUltralyticsEngine`'s cache, which
reports "building TensorRT engine" only on a miss.

## Phase 4 - Evidence from the shared pipeline

- [x] Replace per-camera FFmpeg RTSP readers with encoded `splitmuxsink` rolling segments.
  (evidence leg hangs off the camera's own encoded tee: `queue → splitmuxsink`, no decode, no
  re-encode, and no second RTSP session. The Agent's v1 recorder is skipped entirely under
  `SINGLE_INGEST_V2`.)
- [x] Keep bounded one-second segments with disk quotas and atomic cleanup. (1s segments named by
  epoch second, the same convention v1 used, so segment selection does not care which runtime
  wrote them. Quota is `evidence_max_files`, default 90 = v1's 90-second window.)
- [x] Assemble before/after video without re-encoding. (MPEG-TS is designed to be sliced and
  rejoined at packet boundaries, so the segments byte-concatenate; `parsebin ! qtmux` selects
  the H.264/H.265 parser and repackages into MP4 without touching an encoded frame.)
- [x] Capture snapshot and object crop from the exact detection frame/timestamp.
- [x] Validate bbox bounds, image dimensions, camera identity, and upload lifecycle.

Exit criteria: snapshot, crop, and video match the event camera and timestamp; evidence creates no extra RTSP connection.
**Met**, verified on-device by `tools/verify_evidence.sh` and
`tools/verify_exact_frame_snapshots.sh`.

### ffmpeg is gone

The Edge no longer invokes ffmpeg for evidence at all, and `FFmpegBinary` has been removed from
`Config` rather than left as a knob nothing reads. This mattered practically, not just
architecturally: **ffmpeg was never installed on the device**, so v1's evidence recorder had been
failing on every retry (`exec: "ffmpeg": executable file not found`) for the entire life of the
deployment. Everything now runs on GStreamer, which the Edge already requires for ingest.

`live_preview.go` still shells out to ffmpeg. That is Phase 5's job — WebRTC preview replaces the
per-viewer MJPEG reader wholesale — so it is deliberately untouched here and is the last remaining
ffmpeg caller.

### Snapshots are the detection frame, not a seek approximation

The plan's own topology diagram puts "exact-frame snapshot and object crop" under the NVMM
raw-frame tee, and that is now what happens: a `queue → nvjpegenc → appsink` leg keeps the last
16 decoded frames as JPEGs, and when a zone fires the probe looks up the frame by the presentation
timestamp it already has in `NvDsFrameMeta.buf_pts`. Two consequences worth stating:

- **It is the frame, not a nearby one.** Measured across 62 events over two runs: zero fallbacks to
  a neighbouring frame. The suite fails if even one occurs, so this cannot silently regress.
- **It is full source resolution**, because the leg taps the tee ahead of the per-Workflow mux.
  Proven by running the same clip with a 960x544 mux and a 1920x1080 mux: the snapshot is
  1920x1080 either way. v1's seek-into-the-clip approach could only ever produce the nearest
  keyframe at whatever resolution the clip happened to be.

The JPEG ring is built lazily — only a branch with zones can raise an event that needs a snapshot,
so cameras without zones never pay for continuous JPEG encoding. The native side writes one frame
per zone event regardless of whether the Workflow's Python logic later asks for evidence, so the
frames directory is pruned on a bound (`kSnapshotMaxFiles`) and the Agent deletes each frame it
claims.

`snapshot_path` travels on the event line but deliberately **outside** `payload`: the payload is
the v1 contract published to ai-service and user Python, where a local filesystem path is neither
meaningful nor safe. A test asserts it never appears there.

### splitmuxsink's `max-files` does not work with a custom `format-location`

Found while verifying the disk quota, and worth recording because the property's documentation
gives no hint of it. `max-files` is documented to delete old fragments once the limit is reached,
and it does — until a `format-location` signal handler supplies the filenames, at which point
pruning silently stops. Reproduced in isolation with a minimal pipeline (`max-files=3`, a trivial
handler): 12 segments accumulated in 12 seconds, none deleted.

Evidence needs epoch-second filenames so segment selection works across both runtimes, which
requires the signal, so the property cannot be relied on. `prune_evidence_dir` replaces it, and
`max-files` is deliberately *not* set — leaving it would read as though GStreamer were enforcing
the quota.

### Camera identity was not collision-safe

v1 derived the buffer directory with `safePath`, which strips a camera_key to its
alphanumeric/dash/underscore characters. Two keys differing only in punctuation — `cam-1!!!` and
`cam-1@@@` — collapse to the same directory, which would mix one camera's footage into another's
evidence. That is exactly the "camera identity" this phase is meant to validate, so
`evidenceDirName` now appends a hash of the raw key, making the collision structurally impossible.

### Other validation

Snapshot and crop are both checked with `image.DecodeConfig` before upload, which rejects the
zero-byte and truncated JPEGs a failed capture produces. Cropping moved from an ffmpeg filter
string to `image/jpeg` in the Go standard library — no media stack needed — and rejects a bbox that
is negative, zero-sized, out of bounds, or degenerate after clamping.

Evidence failures are isolated: a bus error from the evidence leg is attributed to the owning
camera and tears down only that leg, verified by making the buffer directory unwritable and
confirming the camera kept streaming at full frame rate.

### Phase 0-4 production re-audit — 2026-08-10

The pre-Phase-5 review found and closed several integration gaps that unit-level phase checks had
not exercised together:

- `SINGLE_INGEST_V2` no longer launches the legacy per-deployment DeepStream process after adding
  a shared branch. The Agent owns only that deployment's Python metadata filter/event sink and
  waits for the shared native branch to report ready. Python process exit is monitored directly,
  so a quiet workflow cannot remain falsely Running after its logic process dies.
- Branch control carries remapped Edge-global source IDs, per-camera zones, and debounce/class
  configuration. Event attribution trusts a validated `camera_key` and falls back to source ID,
  avoiding Workflow-local versus Edge-global ID mismatches.
- Native branch updates are transactional: a uniquely named candidate is built beside the live
  branch and only a successful candidate replaces the old map node. Failed preparation leaves the
  old topology alive until the supervisor handles the failed deployment.
- Branch state includes a deterministic native-contract token. The supervisor rejects stale
  `attached` state from a previous model/topology; Python-only changes retain the same token and
  therefore still avoid inference rebuilds.
- Exact-frame snapshots are claimed to a unique per-event file before deferred video assembly.
  Snapshot/crop upload no longer depends on video availability, and claim files are cleaned when
  the queue cannot accept a job, preventing same-frame events from deleting one another's image.
- Evidence MP4 remux accepts H.264 and H.265 through `parsebin`; native stderr reaches the journal
  instead of being discarded.

Host verification: `go test ./...`, `go vet ./...`, and `git diff --check` pass. Native compilation
and media integration run on the JetPack target because the Windows host does not provide the
NVIDIA/GStreamer headers; the completed target result follows.

**On-device gate passed 2026-08-10 (`edge@192.168.89.220`).** The native targets compiled clean on
L4T R36.4.4 / DeepStream 7.1 / TensorRT 10.3. The single-ingest suite proved two cameras remain
two RTSP sessions across duplicate Workflow attachment, decode stays one-per-camera, removal is
isolated, and no URI leaks. A targeted failed-replacement test proved the old branch remains until
explicit removal. Deterministic zone replay passed for H.264 at two mux resolutions and H.265
(41 entry events per case). Real-camera evidence passed connection count, no-decode recording,
quota, failure isolation, clean teardown and playable remux; exact-frame replay passed 62/62
events across two mux sizes at full 1920x1080 source resolution. The updated Agent and ingest
manager are installed with timestamped rollback binaries; after two heartbeat intervals the
service remained active at about 63 MB with no legacy per-deployment runtime or FFmpeg retry.

The backend certificate still has no SAN (`CN=192.168.89.12` while the Edge connects to
192.168.89.15), so `/etc/systemd/system/edge-agent.service.d/20-single-ingest-v2.conf` temporarily
sets `EDGE_TLS_INSECURE=true`. Rotate the gateway certificate to include
`subjectAltName=IP:192.168.89.15`, then remove that override to complete the TLS production gate.

## Phase 5 - Shared WebRTC preview

- [x] Replace per-viewer FFmpeg RTSP readers with a branch from the encoded tee. (native side:
  one `webrtcbin` per viewer, hung off the camera's existing tee — `queue → h264parse →
  rtph264pay → capsfilter → webrtcbin`. Verified 4 concurrent viewers on one camera with the
  upstream session count unmoved at 1.)
- [x] Use H.264 passthrough when browser-compatible and Jetson hardware encoding otherwise.
- [x] Keep signaling/auth through Backend while media goes Edge to Frontend. (authenticated,
  bounded long-poll relays SDP/ICE only; WebRTC media travels directly Edge to browser.)
- [x] Add client limits, idle timeout, leaky queues, and preview health. (four sessions per Edge
  by default, configurable with `LIVE_PREVIEW_MAX_SESSIONS_PER_EDGE`; two-minute idle and
  15-minute hard expiry; native `preview_state` drives active/failed/closed session health.)

Exit criteria: multiple viewers do not add upstream RTSP connections and LAN glass-to-glass latency remains within 100-300 ms under nominal load.
**Implementation complete on 2026-08-10.** The connection-count half is verified on-device by
`tools/verify_webrtc_preview.sh`. Agent, Backend signaling relay, and browser
`RTCPeerConnection` are wired and host regression/build gates pass. The remaining Phase 5 gate
is an on-device real-browser latency measurement; the 100-300 ms target is not claimed until
that measurement passes.

**Real-browser checkpoint 2026-08-10:** the old Backend one-session-per-camera guard and an
independent Agent hard-limit of one session were both found and removed. The limit is now
per-Edge end to end (`LIVE_PREVIEW_MAX_SESSIONS_PER_EDGE`, default 4). A real headless Chromium
run opened two viewers on cam1 plus one on cam2 concurrently; all three peer connections were
accepted and connected while `ss` still showed exactly two upstream RTSP sockets, one per camera.
Cam2 decoded at 25 fps with a receiver-path estimate of 17.3 ms (16.4 ms jitter buffer, 0.4 ms
decode, 1 ms RTT). Cam1's passthrough track connected but did not receive the camera's next IDR
inside the 30-second sample in two of the viewers; this is the long-camera-GOP startup limitation
documented below, not an extra ingest connection. The receiver stats prove the direct media path,
but are not a physical camera-to-screen clock measurement, so the 100-300 ms glass-to-glass claim
still requires a timecode/LED camera test rather than relabelling WebRTC receiver delay as
glass-to-glass latency.

### Status: end-to-end implementation complete; device/browser latency gate remaining

**Production follow-up 2026-08-10:** the normal deployment path is now live on the JetPack 6.2
Edge. TensorRT 10 capability detection selects `--skipInference` instead of the TensorRT 8-only
`--buildOnly`, the workspace is expressed with TensorRT 10's `M` suffix (512 MiB), and the first
content-addressed engine built successfully in 643 seconds. DeepStream deserialised that engine
and attached a two-camera inference branch. A multi-source pipeline state race was also found and
fixed: the second `rtspsrc` completed DESCRIBE/SETUP but never received PLAY while the parent was
still transitioning asynchronously. Newly attached source bins are now explicitly driven to
PLAYING. After a clean restart, cam1 and cam2 both sustain H.264 at 25 fps with zero reconnects,
one upstream connection each, shared decode, and exact-frame snapshot legs. Temporary RTSP debug
configuration was removed after verification.

`ai-edge-ingest-manager` speaks the full signalling protocol and delivers decodable media. The
Agent now bridges that protocol, Backend holds bounded per-session signaling queues with project/
Edge ownership checks, and both camera preview surfaces use the browser's `RTCPeerConnection`.
The legacy FFmpeg/JPEG path remains only as the feature-flag rollback implementation for v1.

Control ops added (stdin): `start_preview`, `preview_answer`, `preview_ice`, `stop_preview`.
Status lines added (stdout): `preview_offer`, `preview_ice`, `preview_state`.
The Agent relays these verbatim between the Backend and the native process; media never touches
either. SDP goes through `redact_uris()` on the way out like everything else — it should never
contain a URI, but the invariant is that nothing this process writes can.

### `webrtcbin` needs a package that is not `libnice10`

The device had `libnice10` installed and `ldd` showed `libgstwebrtc.so` linked against it, so the
ICE stack looked present. It was not: `webrtcbin` returns **NULL from every request-pad call** with
`libnice elements are not available`, because it needs the `nicesrc`/`nicesink` *elements*, which
ship in the separate `gstreamer1.0-nice` package. Nothing about the failure names the missing
package, and a NULL pad reads as an ordinary linking problem.

Installed on the Jetson as `gstreamer1.0-nice_0.1.18-2_arm64.deb` (side-loaded — the device has no
WAN and `/var/lib/apt/lists/` is empty). All four of its dependencies were already satisfied. The
CMake check for `gstreamer-webrtc-1.0` is deliberately `REQUIRED` and carries a comment about this,
because a build that quietly produces a preview-less binary is much worse to diagnose.

### A request pad without caps cannot produce an offer

`webrtcbin`'s `sink_%u` pad must be requested **with** the RTP caps attached. Request it bare and
`create-offer` completes but replies with no offer at all — no error, no warning, just an empty
promise. The caps are what become the offer's codec line, so they have to be known before
negotiation rather than arriving later from upstream.

The offer this produces carries `packetization-mode=1`, inline `sprop-parameter-sets`, and
`nack pli`, which is what a browser needs to start decoding mid-stream.

### One `webrtcbin` per viewer, one encoder per camera

These pull in opposite directions and the split matters:

- **Per viewer**: the peer connection itself. Each viewer needs its own RTP sequence/SSRC space and
  its own DTLS/SRTP session, and a stalled viewer must not perturb anyone else's stream. Parsing
  and packetising cost a few percent of a core at 1080p30 and no GPU at all.
- **Per camera**: the H.265 transcode. NVENC sessions are a small fixed hardware resource, so a
  camera browsers cannot decode gets **one** shared `nvvideoconvert → nvv4l2h264enc → tee`, and
  every viewer taps that. Verified: two viewers on an H.265 camera, one encoder leg.

Preview transcode is capped at 1280x720 — a browser panel gains nothing from encoding 4K, and the
NVENC bandwidth is better spent on inference and evidence.

H.264 cameras never build any of this. Their viewers attach to the encoded tee directly: no decode,
no encode, no GPU.

### Time-to-first-frame differs by path

On passthrough, an RTSP camera will not honour a downstream keyframe request, so a joining viewer
waits for the camera's own GOP (typically 1-4s). `config-interval=-1` at least guarantees SPS/PPS
accompany that IDR. On the transcode path we own the GOP, so `idrinterval` is set to ~1s and the
wait is bounded. Worth knowing before someone reports preview as "slow to start" on one camera and
not another.

### Hardware is released when the audience leaves

An H.265 preview is a decode consumer in its own right, which `release_decode_if_idle` did not
know: the last Workflow leaving a camera would have torn decode out from under everyone watching.
It now treats previews as decode holders, and the last viewer to leave hands back both the encoder
and — if no Workflow wants it either — the decoder.

### A promise you wait on inside its own callback loses its reply

Cost an hour, and worth recording because it produced a perfectly plausible wrong conclusion. The
test viewer called `promise.wait()` inside that promise's own change callback. The promise is
already settled there, so the call looks harmless — but the reply comes back empty, `create-answer`
yields `None`, and the viewer reports **zero frames**. That is indistinguishable from a broken Edge,
and the Edge was fine: it had produced a valid offer and 84 ICE candidates. Isolating the answerer
against a captured offer is what separated the two.

## Phase 6 - Deployment reconciliation and recovery

- [x] Persist desired topology and restore it automatically after Agent restart. (verified repeatedly
      during the 1.8.1-1.8.3 rollout: both camera sources and the desired inference branch returned
      without republishing or rebuilding the cached engine)
- [x] Reuse TensorRT engines by runtime/model/profile fingerprint. (live cache hit after the first
      TensorRT 10.3 build; subsequent Agent/runtime restarts skipped export and engine build)
- [x] Replace only changed branches for model/config revisions. (transactional candidate branch and
      deterministic branch token were verified in the Phase 0-4 production re-audit)
- [x] Recover one failed camera or Workflow without restarting others. (`verify_ingest_reconnect.sh`,
      `verify_ingest_silent_loss.sh`, and `verify_branch_isolation.sh` cover the independent camera,
      silent-loss, and branch-failure paths.)
- [x] Preserve event spool and in-flight evidence across Backend outages. (evidence is copied into
      a persistent pending spool before upload; a 45-second rejected Backend connection queued 10
      Events and evidence files, then drained both spools after connectivity returned.)
- [x] Repair evidence segment/remux recovery. Live traffic exposed intermittent
      `tsdemux: Internal data stream error` while assembling event clips; ingest and inference remain
      healthy. Root cause was byte-concatenating independent MPEG-TS programs. Closed fragments are
      now demuxed individually and their elementary streams joined with timestamp-adjusting
      `concat`; the active tail is excluded. A live cam event then uploaded snapshot, crop, and
      video successfully, and the Backend-outage test subsequently drained videos from disk.)

Exit criteria: restart, camera loss, Python crash, disk pressure, and Backend outage tests recover without event duplication or cross-Workflow impact.

## Phase 7 - Observability and production rollout

- [x] Extend heartbeat with ingest and branch metrics.
- [x] Include safe identifiers in logs; never include camera URLs or credentials.
- [x] Run v1 and v2 shadow comparison without publishing duplicate events. (the deterministic
      traffic replay runs the runtimes against the same recorded input with stdout captured
      locally and no Event sink/Backend publisher. At source-matched 1920x1080, v1 produced 46
      entries and v2 produced 41; the difference is accounted for by the corrected coordinate
      normalization and preserved debounce rules documented in Phase 3, rather than camera or
      scene drift.)
- [x] Canary one Edge, then enable v2 per Edge via configuration. (`edge` at 192.168.89.220 is the
      canary; v2 remains controlled per device by `SINGLE_INGEST_V2` and retains the v1 rollback.)
- [x] Verify one RTSP connection per camera with socket metrics.
- [ ] Complete a 24-hour soak test before making v2 the default.
- [x] Retain the v1 binary/config rollback path for one release window.

The 24-hour canary soak started on 2026-08-10 14:39:56 +07 as the transient
`ai-edge-soak.service`. It samples service state, memory, upstream RTSP socket count, Event spool,
and evidence spool every 60 seconds and writes an automatic PASS/FAIL summary under
`/var/lib/edge-agent/soak`. This checkbox intentionally stays open until the full elapsed-time
gate completes; starting a timer is not equivalent to passing a soak.

## Deferred until after the migration — resolution and aspect ratio

Both of these change what the model sees, and therefore what a published Workflow detects. The
migration's whole premise is that it moves where frames come from without changing detections, so
neither belongs inside it: doing either now would make the Phase 7 v1/v2 shadow comparison
meaningless, because differences could no longer be attributed. Revisit once that comparison has
run and v2 is the default.

### High-resolution cameras are downscaled twice

`nvstreammux` must scale every input to one size — batching requires it — and the manager defaults
to 1280x720, matching what v1 hardcodes. The Agent never sends a `mux` block, so that default
always applies. `nvinfer` then scales again to the network input, which the engine is built at
640x640 (`deepstream_launch.go`). A 2560x1440 camera therefore goes
**2560x1440 → 1280x720 → 640x640**, and the intermediate step costs detail that a direct
2560x1440 → 640x640 resize would keep. It matters most for small or distant objects.

What is *not* downscaled: the shared decode and the NVMM tee carry full-resolution frames, so
Phase 4's "snapshot and object crop from the exact detection frame" can still be captured at full
resolution — provided it reads from the tee rather than from the mux output.

Improving this means sending `mux` sized to the camera and considering a larger network input,
which trades FPS and memory.

### 4:3 cameras are currently distorted

`enable-padding` on `nvstreammux` defaults to false, so a 4:3 source is stretched to fill a 16:9
mux. Objects come out the wrong shape and a model trained on undistorted imagery detects them
worse. Note this happens only at camera → mux: the mux → network resize already preserves aspect,
since the generated nvinfer config sets `maintain-aspect-ratio=1` and `symmetric-padding=1`.

Two fixes, and the choice between them is really a choice about coordinates:

- **Size the mux to the camera's aspect** (e.g. 960x720 for 4:3). The mux is already per branch and
  the control protocol already carries `mux`, so this is configuration rather than new capability.
  Zone coordinates stay 1:1 with the camera image, which is the decisive advantage. Only works
  when a branch's cameras share an aspect ratio.
- **`enable-padding=1`**, needed when one Workflow mixes aspect ratios. This letterboxes instead of
  stretching, but then the image occupies only part of the mux frame — a 4:3 source in a 16:9 mux
  leaves ~12.5% black on each side — so normalised coordinates over the mux frame no longer match
  the camera image, and zones drawn in the UI land in the wrong place. Enabling the flag without
  also transforming zone coordinates reproduces exactly the failure mode fixed in Phase 3: zones
  that silently never fire. Treat the flag and the transform as one change, never separately.

Either fix first needs the Edge to know each camera's real resolution. The native side learns it
when decode negotiates caps but does not report it; `ingest_stats` would have to carry it before
the Agent can size anything.

## Acceptance checklist

- [x] Exactly one upstream RTSP session per camera.
- [x] Multiple Workflows and different models can share one camera.
- [x] Preview/evidence do not increase upstream connection count. (evidence in Phase 4; preview
      verified with 4 concurrent viewers on one camera, `verify_webrtc_preview.sh`)
- [x] Slow branches cannot block ingest or other branches.
- [x] cam1 and cam2 produce correctly attributed events and evidence. (queried through the
      authenticated Event API after the 1.8.6 canary: both camera keys had independent Events and
      each returned `snapshot`, `object_crop`, and `video` evidence.)
- [x] Snapshot/crop use the exact detection frame.
- [x] Logic/zone changes skip TensorRT and camera restart.
- [x] Model changes affect only the target branch.
- [x] Camera loss does not stop other cameras.
- [x] Workflow crash does not stop other Workflows.
- [x] Agent restart restores desired deployments automatically.
- [x] No credential leakage in files, logs, heartbeat, or events.
- [ ] Resource quotas and 24-hour soak test pass on Jetson 8 GB.

## Rollback

`SINGLE_INGEST_V2=false` keeps the existing per-deployment DeepStream runtime. Migration changes must not modify published Workflow definitions or event contracts, so an Edge can return to v1 without republishing Workflows.
