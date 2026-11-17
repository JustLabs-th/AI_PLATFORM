# AI DeepStream Runtime

Native Jetson data plane for Workflow definitions whose `runtime.backend` is
`deepstream`. It consumes the non-secret manifest produced by Edge Agent.
Camera RTSP URLs are supplied only as `AI_CAMERA_RTSP_<source_id>` environment
variables. Standard output is reserved for NDJSON detection events; diagnostics
go to standard error.

Target baseline: JetPack 5.1.2, DeepStream 6.3, TensorRT 8.5.x. The single-ingest
v2 work targets JetPack 6.2 (L4T R36.4.x, GStreamer 1.20) with DeepStream 7.1 and
TensorRT 10.3; both platforms build warning-free from this tree.

## Runtime dependency: `gstreamer1.0-nice`

The WebRTC preview needs the `nicesrc`/`nicesink` elements, which ship in
`gstreamer1.0-nice` — a **different package from `libnice10`**. With only
`libnice10` installed, `webrtcbin` loads, links against libnice, inspects
normally, and then returns NULL from every request-pad call with
`libnice elements are not available`. Nothing in that failure names the package.

```sh
sudo apt-get install gstreamer1.0-nice   # or side-load the .deb on an offline device
gst-inspect-1.0 nicesrc                  # must print a factory, not nothing
```

Build on the target Jetson after DeepStream development files are installed:

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j2
sudo cmake --install build
```

The build also installs its YOLOv8 output parser as
`/usr/local/lib/libai_yolo_parser.so`. Override that location with
`DEEPSTREAM_YOLO_PARSER_LIBRARY` when required.

## Verifying single ingest

`ai-edge-ingest-manager` must open exactly one upstream RTSP session per
`camera_key` regardless of how many Workflow branches reference it. That cannot
be unit-tested, so prove it on the device:

```sh
tools/verify_single_ingest.sh                       # synthetic cameras, no LAN needed
tools/verify_ingest_reconnect.sh                    # camera dies with a clean EOS
CAM_IP=10.0.0.5 tools/verify_ingest_silent_loss.sh  # camera dies silently (needs sudo)
C1=10.0.0.5 C2=10.0.0.6 tools/verify_real_cameras.sh
C1=10.0.0.5 tools/verify_inference_branches.sh      # 2 Workflows, 2 models, 1 camera
C1=10.0.0.5 tools/verify_branch_isolation.sh        # a broken Workflow fails alone
C1=10.0.0.5 tools/verify_zones.sh                   # zones load and evaluate
tools/verify_zone_events.sh                         # entries fire, H.264 and H.265
C1=10.0.0.5 tools/verify_evidence.sh                # rolling segments, quota, isolation
tools/verify_exact_frame_snapshots.sh               # snapshot IS the detection frame
tools/verify_webrtc_preview.sh                      # many viewers, still one RTSP session
```

`BUILD=...` points any of them at another build directory.

The first two start `ai-rtsp-test-server` (synthetic loopback H.264 cameras,
built only when `gstreamer-rtsp-server-1.0` is installed and never installed to
the image), drive the manager through add/remove of cameras and branches, and
count the manager's ESTABLISHED sockets and decoder instances at each step.
They also assert no RTSP URI or camera host:port ever reaches stdout or stderr.
A bench device with no camera LAN can run them.

The last two need real cameras and prove what loopback cannot: real GOP
structure, VBR, 2K surfaces pressuring the NVMM pool, and a silent link loss
that produces no EOS at all. Run both sets — the synthetic suite is the
deterministic, repeatable check; the real-camera suite is the one that catches
hardware behaviour.

`verify_webrtc_preview.sh` deserves a note on what it does *not* accept as
proof. ICE can complete and DTLS can hand shake while zero video is delivered —
that is what a broken preview actually looks like — so the viewer
(`tools/webrtc_test_viewer.py`, a stand-in for the browser) decodes the stream
and the assertion is on frame count, never on connection state. It covers both
codec paths: H.264 passthrough off the encoded tee, and H.265 through the shared
transcode, where it also asserts that two viewers consume only one encoder.

From Edge Agent 1.9.41, H.264 cameras with an existing Workflow decoder also
preview from the shared decoded feed, using one bounded-GOP H.264 encoder per
camera while viewers are present. This avoids a late viewer waiting for the
camera's next SPS/PPS/IDR beyond the Camera node's 20-second frame deadline.
Preview-only H.264 still uses passthrough without allocating a decoder/encoder;
its first-frame delay remains dependent on the camera's GOP. Orin Nano uses
the software x264 fallback, so viewing a Workflow camera adds CPU encoding cost.

`tools/verify_preview_join.py --runtime /path/to/ai-edge-ingest-manager` tests
late joins against a 100-second-GOP synthetic H.264 source with a warmed,
model-free Workflow decoder. It decodes frames, opens two viewers together,
repeats the session lifecycle, and verifies one upstream RTSP connection and
one shared encoder per viewing cycle. Use `--passthrough` or `--codec h265`
for the other paths. It runs unprivileged on a Jetson with the existing
GStreamer Python bindings and RTSP server library, without real camera access.
`tools/verify_local_preview.py --camera <key>` instead tests the running
Agent's shared local preview, counting decoded frames without camera credentials.

Still uncovered: real H.265 *cameras* (the checks use a replayed H.265 clip; no
real H.265 camera has been available), and glass-to-glass latency, which needs a
real browser and so stays open until the Frontend leg lands.
