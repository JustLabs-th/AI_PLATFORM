// ai-edge-ingest-manager — Phase 1 of the single-ingest v2 migration.
//
// One process per Edge owns every upstream RTSP session. Each camera_key
// builds exactly one source bin (rtspsrc -> depay -> parse -> tee); any
// number of downstream consumers (Phase 2 workflow branches, Phase 4
// evidence, Phase 5 preview) will attach to the tee without opening new
// upstream connections.
//
// Control protocol: NDJSON on stdin, one command per line.
//   {"op":"add_camera","camera_key":"cam1","uri":"rtsp://...","latency_ms":200,"source_id":0,
//    "evidence_dir":"/var/lib/edge-agent/evidence/buffer/cam1","evidence_max_files":90}
//   {"op":"remove_camera","camera_key":"cam1"}
//   {"op":"shutdown"}
// evidence_dir/evidence_max_files are optional: omitted or empty means this
// camera does not buffer evidence.
// RTSP URIs arrive ONLY over stdin — never argv (visible in /proc) and never
// a manifest file. Nothing this process writes (stdout, stderr) may contain
// a URI; redact_uris() enforces that on every log line.
//
// Status protocol: NDJSON on stdout.
//   {"type":"ready"}                                     once at startup
//   {"type":"ingest_state","camera_key":...,"state":...} on every transition
//   {"type":"ingest_stats","camera_key":...,...}         every stats tick
#include <gst/gst.h>
#include <gst/app/gstappsink.h>  // evidence snapshots are pulled out via appsink
#include <gst/app/gstappsrc.h>   // MVS preview frames are pushed in via appsrc
#include <gst/sdp/sdp.h>         // SDP offer/answer for WebRTC preview (Phase 5)
#define GST_USE_UNSTABLE_API     // gst/webrtc is still API-unstable upstream
#include <gst/webrtc/webrtc.h>
#undef GST_USE_UNSTABLE_API
#include <gstnvdsmeta.h>
#include <gstnvdsinfer.h>  // NvDsInferTensorMeta attached by nvinfer
#include <json-glib/json-glib.h>
#include <nvdsinfer.h>
#include <nvdsmeta.h>
#include <glib/gstdio.h>  // g_mkdir_with_parents, for the evidence buffer directory

#ifdef HAVE_MVS
// Hikrobot MVS SDK — GigE Vision camera discovery/read/apply (config path).
// Soft-guarded by CMake: absent SDK => the mvs_* control ops answer
// "MVS SDK not built in" and nothing here is compiled.
#include <MvCameraControl.h>
#endif

#include <algorithm>
#include <atomic>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <deque>
#include <fstream>
#include <functional>
#include <cstdlib>
#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <tuple>
#include <utility>
#include <vector>

#include <gst/video/video.h>  // GstVideoInfo: stride/format of GigE host frames
#include "measure/line_distance.hpp"
#include "measure/line_distance_self_test.hpp"

namespace {

constexpr int kStatsIntervalSec = 5;
constexpr int kStallTimeoutSec = 10;
constexpr int kBackoffCapSec = 60;
// A source must stream this long before its reconnect backoff resets —
// otherwise a camera that dies a moment after connecting resets its own
// backoff every attempt and hammers the network at the minimum interval.
constexpr int kBackoffResetAfterStreamingSec = 30;

// Encoded buffers are ordinary host memory, so the pre-decoder queue can be
// generous — it absorbs jitter without costing anything scarce.
constexpr int kDecodeInputQueueBuffers = 30;
// Decoded buffers are NVMM surfaces from a small fixed pool. Every buffer
// sitting in a branch queue is a surface the decoder cannot reuse, so if these
// queues are deep, a few branches can starve decode for the whole camera.
// Keep them shallow: a branch that falls behind should drop frames (it is
// leaky) rather than hoard GPU surfaces.
constexpr int kNvmmLegQueueBuffers = 4;
// Surfaces beyond the driver's minimum, sized to cover the shallow queues of
// several concurrent branches plus frames in flight inside the DeepStream
// chain. Property range is 0-55 and is only settable in NULL/READY.
constexpr int kDecoderExtraSurfaces = 16;
// Evidence buffers are host-memory stream copies (no decode), so — like the
// pre-decoder queue — this can be generous: it only has to absorb a momentary
// disk stall, never anything GPU-scarce.
constexpr int kEvidenceQueueBuffers = 60;
// One-second segments; matches the Agent's (Unix-epoch).ts naming and the
// v1 runtime's ffmpeg `-segment_time 1`, so the assembly logic that selects a
// window from segment filenames is unchanged by which runtime wrote them.
constexpr guint64 kEvidenceSegmentSeconds = 1;
// Rolling-buffer depth when the Agent does not specify one: 90 one-second
// segments, matching v1's fixed 90-second EvidenceManager.prune() window.
constexpr guint kEvidenceDefaultMaxFiles = 90;
// Decoded frames held as JPEGs so a zone event can be matched to the EXACT
// frame that produced it. The zone probe sits behind the mux
// (batched-push-timeout), nvinfer and nvtracker, so it observes a frame
// noticeably later than the snapshot leg — which taps the NVMM tee directly.
// The ring only has to span that skew: ~0.5s at 30fps covers it several times
// over. Each entry is one full-resolution JPEG (~400 KB at 2560x1440), so this
// is roughly 6 MB per camera.
constexpr size_t kSnapshotRingFrames = 16;
// Snapshot JPEGs written for zone events but never claimed (the Workflow's
// Python logic declined evidence for that event) are pruned like segments.
constexpr guint kSnapshotMaxFiles = 64;


// Behavior-preserving decomposition: these implementation units are included
// into one translation unit so anonymous-namespace/internal linkage semantics
// remain identical while responsibilities are separated for incremental tests.
#include "runtime/detail/camera_types.ipp"
#include "runtime/detail/runtime_types.ipp"
#include "runtime/detail/geometry_zone.ipp"
#include "runtime/detail/manager_types.ipp"
#include "runtime/detail/logging_stats.ipp"
#include "runtime/detail/compute_hw.ipp"
#include "runtime/detail/rtsp_ingest.ipp"
#include "runtime/detail/evidence_snapshot.ipp"
#include "runtime/detail/webrtc_preview.ipp"
#include "runtime/detail/measure_node.ipp"
#include "runtime/detail/inference_pose.ipp"
#include "runtime/detail/zone_events.ipp"
#include "runtime/detail/branch_pipeline.ipp"
#include "runtime/detail/reconnect_stats_bus.ipp"
#include "runtime/detail/control_handlers.ipp"
#include "runtime/detail/mvs_camera.ipp"
#include "runtime/detail/preview_control.ipp"
#include "runtime/detail/self_tests.ipp"
int main(int argc, char** argv) {
  // Camera ingest is LAN-only by definition; GIO's GSocketClient honors
  // proxy environment variables, and a host-level corporate proxy silently
  // reroutes (and kills) every RTSP connect. Confirmed live on a Jetson with
  // /etc/environment proxies whose no_proxy did not cover the camera subnet.
  for (const char* name : {"http_proxy", "https_proxy", "all_proxy",
                           "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"}) {
    g_unsetenv(name);
  }
  // Optional behaviours this binary implements. The Agent reports them in its
  // heartbeat, so the backend never deploys a node this runtime cannot run.
  if (argc == 2 && std::string(argv[1]) == "--features") {
    std::fprintf(stdout, "{\"features\":[\"image_measure_v1\"]}\n");
    return 0;
  }
  if (argc == 2 && std::string(argv[1]) == "--self-test-measure") {
    return measure::line_distance_self_test(stdout) ? 0 : 1;
  }
  if (argc == 2 && std::string(argv[1]) == "--measure-payload-sample") {
    std::fprintf(stdout, "%s\n", measure_payload_sample().c_str());
    return 0;
  }
  gst_init(&argc, &argv);
  if (argc == 2 && std::string(argv[1]) == "--self-test-preview-lifetime") {
    const bool ok = preview_lifetime_self_test();
    std::fprintf(stdout, "preview lifetime self-test %s\n", ok ? "passed" : "failed");
    return ok ? 0 : 1;
  }
  if (argc == 2 && std::string(argv[1]) == "--self-test-pose-parser") {
    if (!pose_parser_self_test()) {
      std::fprintf(stderr, "pose parser self-test failed\n");
      return 1;
    }
    std::fprintf(stdout, "pose parser self-test passed (raw + end-to-end, max_people=10)\n");
    return 0;
  }
  if (argc == 2 && std::string(argv[1]) == "--self-test-fatal-errors") {
    if (!fatal_cuda_error_self_test()) {
      std::fprintf(stderr, "fatal error classifier self-test failed\n");
      return 1;
    }
    std::fprintf(stdout, "fatal error classifier self-test passed\n");
    return 0;
  }
  if (argc != 1) {
    // No arguments by design: camera bindings are stdin-only so URIs never
    // appear in /proc/<pid>/cmdline.
    std::fprintf(stderr, "usage: ai-edge-ingest-manager (control on stdin)\n");
    return 2;
  }

  Manager manager;
  g_manager = &manager;
  manager.pipeline = gst_pipeline_new("ai-edge-ingest");
  if (!manager.pipeline) {
    std::fprintf(stderr, "fatal: could not create pipeline\n");
    return 1;
  }
  manager.loop = g_main_loop_new(nullptr, FALSE);

  GstBus* bus = gst_pipeline_get_bus(GST_PIPELINE(manager.pipeline));
  gst_bus_add_watch(bus, bus_message, &manager);
  gst_object_unref(bus);

  GIOChannel* stdin_channel = g_io_channel_unix_new(0);
  g_io_channel_set_line_term(stdin_channel, "\n", 1);
  g_io_add_watch(stdin_channel, static_cast<GIOCondition>(G_IO_IN | G_IO_HUP | G_IO_ERR), stdin_ready, &manager);

  g_timeout_add_seconds(1, stall_tick, &manager);
  g_timeout_add_seconds(kStatsIntervalSec, stats_tick, &manager);

  // An empty pipeline (no cameras yet) still runs: PLAYING with zero bins is
  // legal, and add_camera syncs each new bin to this state.
  if (gst_element_set_state(manager.pipeline, GST_STATE_PLAYING) == GST_STATE_CHANGE_FAILURE) {
    std::fprintf(stderr, "fatal: pipeline failed to start\n");
    return 1;
  }

#ifdef HAVE_MVS
  mvs::g_worker.start();
#endif

  {
    JsonBuilder* b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, "ready");
    json_builder_end_object(b);
    emit_json(b);
  }
  log_line("", "ingest manager ready");

  g_main_loop_run(manager.loop);

  for (auto& [deployment_id, branch] : manager.branches) {
    for (auto& [camera_key, leg] : branch.legs) detach_branch_leg(manager, leg);
  }
  manager.branches.clear();
  for (auto& [key, source_ptr] : manager.sources) {
    if (source_ptr->retry_timeout_id != 0) g_source_remove(source_ptr->retry_timeout_id);
    teardown_snapshot_leg(manager, *source_ptr);
    teardown_preview_transcode(manager, *source_ptr);
    if (source_ptr->spec.source_kind == "mvs")
      teardown_mvs_ingest_source(manager, *source_ptr);
    else
      teardown_decode(manager, *source_ptr);
    teardown_evidence(manager, *source_ptr);
    teardown_source_bin(manager, *source_ptr);
  }
  manager.sources.clear();
#ifdef HAVE_MVS
  mvs::g_worker.stop();
#endif
  gst_element_set_state(manager.pipeline, GST_STATE_NULL);
  g_io_channel_unref(stdin_channel);
  gst_object_unref(manager.pipeline);
  g_main_loop_unref(manager.loop);
  return manager.fatal_gpu_error ? 1 : 0;
}
