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

struct CameraSpec {
  std::string camera_key;
  std::string uri;   // secret: never logged, never serialized
  std::string source_kind{"rtsp"};
  std::string serial_number;
  std::string device_ip;
  std::string pixel_format;
  double exposure_us{0}, gain_db{0}, frame_rate{0};
  int latency_ms{200};
  int source_id{-1};
};

// gst_element_get_request_pad was renamed in 1.20 (JetPack 6.2 target); the
// old name is still needed for 1.16 (JetPack 5 fleet) and warns there.
GstPad* request_pad(GstElement* element, const char* template_name) {
#if GST_CHECK_VERSION(1, 20, 0)
  return gst_element_request_pad_simple(element, template_name);
#else
  return gst_element_get_request_pad(element, template_name);
#endif
}

enum class SourceState { Connecting, Streaming, Stalled, Reconnecting };

const char* state_name(SourceState state) {
  switch (state) {
    case SourceState::Connecting: return "connecting";
    case SourceState::Streaming: return "streaming";
    case SourceState::Stalled: return "stalled";
    case SourceState::Reconnecting: return "reconnecting";
  }
  return "unknown";
}

struct CameraSource {
  CameraSpec spec;
  GstElement* bin{};            // rtspsrc->depay->parse; replaced on reconnect
  // The tee and its monitor leg live at PIPELINE level and persist across
  // source-bin reconnects, so attached Workflow branches never observe a
  // camera reconnect (invariant: reconnects must not disturb branches).
  GstElement* tee{};
  GstElement* monitor_queue{};
  GstElement* monitor_sink{};
  SourceState state{SourceState::Connecting};
  std::string codec;            // "h264" | "h265" | "" until negotiated

  // Shared decode, built once per camera and reused by every Workflow branch:
  //   encoded tee -> decode_queue -> decoder -> nvmm_queue -> nvmm_tee
  // It also lives at PIPELINE level, so a camera reconnect swaps only the
  // source bin and attached branches keep their decoded feed.
  // Built lazily on the first branch attach: a camera that exists only for
  // preview or evidence must not occupy a hardware decoder session.
  GstElement* decode_queue{};
  GstElement* decoder{};
  GstElement* nvmm_queue{};
  GstElement* nvmm_tee{};
  GstPad* decode_tee_pad{};     // request pad on the encoded tee feeding decode
  std::string decode_codec;     // codec the current decoder was built for

  // MVS raw source: appsrc(BGR host memory) -> videoconvert ->
  // nvvideoconvert -> NVMM tee. These are separate from the RTSP encoded
  // source/decode members because no codec or hardware decoder is involved.
  GstElement* mvs_appsrc{};
  GstElement* mvs_queue{};
  GstElement* mvs_cpu_convert{};
  GstElement* mvs_nv_convert{};
  GstElement* mvs_caps{};

  // Evidence recording: encoded tee -> queue -> splitmuxsink, writing rolling
  // 1s segments directly to the Agent-owned buffer directory. Lives at
  // PIPELINE level like the tee itself — built once per camera, independent
  // of any Workflow branch, and unaffected by source-bin reconnects. Empty
  // evidence_dir means the Agent has not requested recording for this camera.
  GstElement* evidence_queue{};
  GstElement* evidence_sink{};       // splitmuxsink
  GstPad* evidence_tee_pad{};        // request pad on the encoded tee
  std::string evidence_dir;
  guint evidence_max_files{};        // 0 -> kEvidenceDefaultMaxFiles
  gint64 evidence_segments{};        // cumulative, written from format-location

  // Browser-compatible preview source for cameras whose own codec is not one
  // browsers accept over WebRTC (H.265):
  //   NVMM tee -> queue -> nvvideoconvert -> videoconvert -> videoscale
  //            -> x264enc/nvv4l2h264enc -> h264parse -> tee
  // Built once per camera and shared by every viewer, for the same reason
  // decode is shared: NVENC sessions are a small fixed hardware resource, and
  // one encoder per viewer would exhaust them at three or four people watching.
  // H.264 cameras never build this — their viewers attach straight to the
  // encoded tee and cost no GPU at all.
  GstElement* preview_convert{};
  GstElement* preview_cpu_convert{};
  GstElement* preview_scale{};
  GstElement* preview_encoder{};
  GstElement* preview_parse{};
  GstElement* preview_tee{};
  GstPad* preview_tee_pad{};    // request pad on the NVMM tee
  bool preview_input_logged{};
  bool preview_output_logged{};

  // Exact-frame snapshots: NVMM tee -> queue -> nvjpegenc -> appsink, keeping
  // the last few decoded frames as JPEGs so a zone event can be matched to the
  // frame that actually produced it rather than seeking into recorded video
  // and landing on whatever keyframe is nearest. Full source resolution,
  // because it taps the tee before the per-Workflow mux scales anything.
  // Built lazily: only a branch with zones can produce an event that needs one.
  GstElement* snapshot_queue{};
  GstElement* snapshot_encoder{};
  GstElement* snapshot_sink{};       // appsink
  GstPad* snapshot_tee_pad{};        // request pad on the NVMM tee
  std::string snapshot_dir;          // <evidence_dir>/frames
  // Written by the appsink's streaming thread, read by the zone probe's
  // streaming thread — different threads, so this needs a real lock rather
  // than the atomics used for the plain counters elsewhere.
  std::mutex snapshot_mutex;
  std::deque<std::pair<GstClockTime, std::vector<guint8>>> snapshot_ring;
  gint64 snapshots_written{};
  gint64 decoded_frames{};      // written from the decoder's streaming thread
  gint64 prev_decoded_frames{};
  gint64 preview_frames{};
  gint64 prev_preview_frames{};

  // Stats counters, written from streaming threads via pad probe.
  gint64 buffers_total{};
  gint64 bytes_total{};
  gint64 last_buffer_us{};      // g_get_monotonic_time() of last buffer

  // Deltas snapshotted by the stats tick (main loop only).
  gint64 prev_buffers{};
  gint64 prev_bytes{};
  gint64 prev_stats_us{};

  int reconnects{};
  int backoff_attempts{};
  guint retry_timeout_id{};     // pending reconnect g_timeout, 0 if none
  gint64 streaming_since_us{};
  std::string last_error;       // already redacted
  guint64 bin_seq{};            // distinguishes rebuilt bins with equal names
};

// BranchLeg is one Workflow branch's attachment to one camera's decoded NVMM
// tee. The inference chain (nvstreammux -> nvinfer -> nvtracker -> zones) will
// replace the fakesink; everything up to and including the leaky queue is the
// isolation boundary and does not change.
//
// A leg with a null queue is *pending*: the branch asked for a camera whose
// codec is not negotiated yet, so there is nothing to attach to. It is
// attached for real from source_pad_added once decode exists. Pending legs are
// how a deployment can be reconciled before its cameras finish connecting.
struct BranchLeg {
  GstElement* queue{};
  GstElement* sink{};   // only used by inference-less branches
  GstPad* tee_pad{};    // request pad on the camera's NVMM tee
  GstPad* mux_pad{};    // request pad on the branch's nvstreammux, if any
  int source_id{-1};    // mux pad index, stable per camera
  gint64 buffers{};
  bool attached() const { return queue != nullptr; }
};

// Per-Workflow inference settings. Either point at a ready-made nvinfer config
// (config_path) or supply the pieces and let the manager generate one.
struct BranchInference {
  std::string config_path;   // used as-is when set
  std::string engine_path;
  std::string parser_lib;
  double confidence{0.5};
  double iou{0.45};
  int max_objects{300};
  int num_classes{1};
  std::vector<std::string> class_names;
};

struct WorkflowBranch;

struct BranchModel {
  std::string tool_key;
  std::string task{"detect"};
  std::string stage{"primary"};
  std::string operate_on;
  std::string trigger_model;
  std::vector<std::string> trigger_classes;
  int activation_ms{5000};
  int gie_id{};
  BranchInference inference;
  GstElement* infer{};
  GstElement* queue{};
  GstElement* sink{};
  GstPad* tee_pad{};
  std::string generated_config;
  std::string primary_class_name{"object"};
  gint64 active_until_us{};
  std::map<int, gint64> last_emit_by_source;
  gint64 inferred_buffers{};
  gint64 prev_inferred_buffers{};
  gint64 candidate_buffers{};
  gint64 prev_candidate_buffers{};
  gint64 engine_bytes{};
  WorkflowBranch* owner{};
  bool failed{};
  std::string last_error;
};

struct BranchTracker {
  bool enabled{true};
  std::string ll_lib;
  std::string ll_config;
  int width{640};
  int height{384};
};

// --- zones -------------------------------------------------------------------
//
// Ported verbatim from the v1 runtime (src/main.cpp). The migration must not
// change what a published Workflow detects — only where the frames come from —
// so the geometry, the hysteresis band, and the entry/exit debounce rules are
// kept identical rather than reimplemented.

struct Point {
  double x{};
  double y{};
};

struct Zone {
  std::string id;
  std::string name;
  std::vector<Point> polygon;
  std::string trigger_mode{"entry"};
};

struct TrackState {
  bool inside{false};        // debounced/confirmed state
  bool armed{false};         // confirmed outside before an entry is legal
  int consecutive_inside{0};
  int consecutive_outside{0};
  guint64 last_frame{};
};

// Leaving a zone needs a longer confirmation than entering it. A detector's
// bottom-center anchor commonly oscillates across the polygon edge for a few
// frames while the vehicle itself has not left. Re-arming after one outside
// frame turns that jitter into an event storm.
constexpr int kMinimumExitFrames = 15;
constexpr double kZoneHysteresis = 0.01;  // normalized: ~13 px at 1280 wide

// source_id, track_id, zone_id — scoped inside one branch, so two Workflows
// watching the same camera keep entirely separate zone state.
using TrackKey = std::tuple<int, guint64, std::string>;

bool point_in_polygon(const Point& point, const std::vector<Point>& polygon) {
  bool inside = false;
  for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
    const Point& a = polygon[i];
    const Point& b = polygon[j];
    const bool crosses = ((a.y > point.y) != (b.y > point.y)) &&
                         (point.x < (b.x - a.x) * (point.y - a.y) / ((b.y - a.y) + 1e-12) + a.x);
    if (crosses) inside = !inside;
  }
  return inside;
}

double distance_to_segment(const Point& p, const Point& a, const Point& b) {
  const double dx = b.x - a.x, dy = b.y - a.y;
  const double length2 = dx * dx + dy * dy;
  if (length2 <= 1e-12) return std::hypot(p.x - a.x, p.y - a.y);
  const double t = std::max(0.0, std::min(1.0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return std::hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

double distance_to_polygon(const Point& point, const std::vector<Point>& polygon) {
  double distance = 1e9;
  for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++)
    distance = std::min(distance, distance_to_segment(point, polygon[j], polygon[i]));
  return distance;
}

// WorkflowBranch owns one deployment's private inference chain:
//   NVMM tee -> queue -> nvstreammux -> primary nvinfer -> nvtracker
//            -> zero or more secondary nvinfer elements -> sink
// The mux is per branch, not shared, because batch size and push timeout are
// per-Workflow properties: sharing one mux would couple an idle Workflow's
// batching to a busy one's, which is exactly the cross-Workflow interference
// this migration exists to remove.
struct WorkflowBranch {
  std::string deployment_id;
  std::string branch_token;
  // Unique for each materialisation of a logical deployment. During an
  // update the old and candidate branches coexist briefly, so GStreamer
  // element names and generated config paths cannot use deployment_id.
  std::string runtime_id;
  std::map<std::string, BranchLeg> legs;  // camera_key -> leg

  bool has_inference{false};
  BranchInference inference;
  std::vector<BranchModel> models;
  BranchTracker tracker;
  int mux_width{1280};
  int mux_height{720};
  int batched_push_timeout_us{66000};

  // Zone evaluation, per branch. source_id -> that camera's zones, so a
  // detection is matched against only the zones drawn for the camera it came
  // from. Track state is per branch by construction: two Workflows over one
  // camera each keep their own confirmations and fire independently.
  std::map<int, std::vector<Zone>> zones;
  std::map<int, std::string> camera_keys;  // source_id -> camera_key, for the payload
  // source_id -> the camera whose snapshot ring an event on that source should
  // be matched against. Held per branch, populated when the leg attaches and
  // cleared when it detaches, so the zone probe never has to read
  // manager.sources from a streaming thread while the main loop mutates it.
  std::map<int, CameraSource*> snapshot_sources;
  // tracks is owned exclusively by the streaming thread that runs the zone
  // probe. The stats tick runs on the main loop and must NOT touch it —
  // reading .size() there is a data race on a std::map being mutated
  // concurrently, which is undefined behaviour and in practice wedged the
  // probe thread and backpressured the camera into a reconnect loop.
  // tracked_count mirrors the size atomically for reporting.
  std::map<TrackKey, TrackState> tracks;
  gint64 tracked_count{};
  gint64 armed_count{};
  gint64 inside_count{};
  int min_track_frames{1};
  int stale_track_frames{90};
  std::string class_name{"object"};
  gint64 events_emitted{};
  // Full-frame primary detections feed metadata logic (OCR/grouping) at a
  // bounded rate. Owned by the branch streaming thread, like tracks.
  std::map<int, gint64> last_primary_metadata_emit_us;

  GstElement* mux{};
  GstElement* infer{};
  GstElement* tracker_el{};
  GstElement* model_tee{};
  GstElement* output_queue{};
  GstElement* sink{};
  std::string generated_config;  // file we wrote and must clean up
  bool failed{false};
  gint64 inferred_buffers{};
  gint64 prev_inferred_buffers{};
};

// Defined with the preview machinery below; Manager only holds them by
// pointer, and its destructor runs in main() where the type is complete.
struct PreviewSession;

struct OverlaySubscription {
  std::string camera_key;
  std::string deployment_id;
  gint64 last_emit_us{};
};

struct Manager {
  GstElement* pipeline{};
  GMainLoop* loop{};
  std::map<std::string, std::unique_ptr<CameraSource>> sources;
  std::map<std::string, WorkflowBranch> branches;  // deployment_id -> branch
  // session_id -> one viewer's WebRTC leg. Keyed by session rather than by
  // camera because several viewers may watch one camera, and each is an
  // independent peer connection.
  std::map<std::string, std::unique_ptr<PreviewSession>> previews;
  // Preview sessions are created on the GLib main loop while overlay
  // subscriptions are read/throttled from the inference streaming thread.
  std::mutex preview_mutex;
  std::map<std::string, OverlaySubscription> overlay_subscriptions;
  guint64 bin_seq{};
  guint gie_seq{};
  bool shutting_down{};
  // CUDA illegal-address errors poison the process-wide CUDA context.  The
  // affected branch cannot be recovered in-process; exit non-zero so the Go
  // supervisor can relaunch this runtime and replay the desired topology.
  bool fatal_gpu_error{};
};

Manager* g_manager = nullptr;

// Defined below with the branch machinery; called from source_pad_added, which
// is the only place a camera's codec — and therefore its decoder — can first
// become knowable.
void attach_pending_legs(Manager& manager, CameraSource& source);
void schedule_reconnect(Manager& manager, CameraSource& source, const std::string& reason);
void emit_branch_state(const WorkflowBranch& branch, const std::string& state);

// --- logging (URI-safe) ------------------------------------------------------

// Replace anything that looks like an RTSP/RTSPS URI so GStreamer error
// strings (which embed the location, credentials included) can never leak.
std::string redact_uris(const std::string& text) {
  static GRegex* regex = nullptr;
  if (!regex) {
    regex = g_regex_new("rtsps?://[^\\s\"'()<>]*", G_REGEX_CASELESS, static_cast<GRegexMatchFlags>(0), nullptr);
  }
  if (!regex) return "(redaction unavailable)";
  gchar* replaced = g_regex_replace_literal(regex, text.c_str(), -1, 0, "rtsp://<redacted>", static_cast<GRegexMatchFlags>(0), nullptr);
  if (!replaced) return "(redaction failed)";
  std::string result(replaced);
  g_free(replaced);
  return result;
}

bool is_fatal_cuda_error(const std::string& text, const std::string& detail) {
  std::string combined = text + "\n" + detail;
  std::transform(combined.begin(), combined.end(), combined.begin(), [](unsigned char value) {
    return static_cast<char>(g_ascii_tolower(value));
  });
  return combined.find("cudaerrorillegaladdress") != std::string::npos ||
         combined.find("cuda error 700") != std::string::npos ||
         combined.find("cuda error: 700") != std::string::npos ||
         combined.find("cuda_err_no: 700") != std::string::npos ||
         combined.find("illegal memory access") != std::string::npos;
}

bool is_fatal_gpu_pipeline_error(const std::string& text, const std::string& detail,
                                 const std::string& origin) {
  if (is_fatal_cuda_error(text, detail)) return true;
  std::string normalized_text = text;
  std::string normalized_origin = origin;
  std::transform(normalized_text.begin(), normalized_text.end(), normalized_text.begin(),
                 [](unsigned char value) { return static_cast<char>(g_ascii_tolower(value)); });
  std::transform(normalized_origin.begin(), normalized_origin.end(), normalized_origin.begin(),
                 [](unsigned char value) { return static_cast<char>(g_ascii_tolower(value)); });
  // DeepStream logs cudaErrorIllegalAddress directly from gstnvinfer, but the
  // bus error delivered to this callback contains only this shorter message.
  // Restrict the fallback to an inference element so ordinary camera/video
  // conversion failures retain their existing isolation behavior.
  return normalized_text.find("buffer conversion failed") != std::string::npos &&
         normalized_origin.find("infer") != std::string::npos;
}

void log_line(const std::string& camera_key, const std::string& message) {
  const std::string safe = redact_uris(message);
  if (camera_key.empty()) {
    std::fprintf(stderr, "[ingest] %s\n", safe.c_str());
  } else {
    std::fprintf(stderr, "[ingest] camera=%s %s\n", camera_key.c_str(), safe.c_str());
  }
  std::fflush(stderr);
}

// --- status output -----------------------------------------------------------

void emit_json(JsonBuilder* builder) {
  JsonGenerator* generator = json_generator_new();
  JsonNode* root = json_builder_get_root(builder);
  json_generator_set_root(generator, root);
  gchar* encoded = json_generator_to_data(generator, nullptr);
  // Zone events are emitted from a streaming thread while status lines come
  // from the main loop. stdio locks each call individually, so writing the
  // payload and the newline separately would let the two interleave and splice
  // one NDJSON line into the middle of another. Hold the lock across all of it.
  flockfile(stdout);
  std::fputs(encoded, stdout);
  std::fputc('\n', stdout);
  std::fflush(stdout);
  funlockfile(stdout);
  g_free(encoded);
  json_node_free(root);
  g_object_unref(generator);
  g_object_unref(builder);
}

void emit_state(const CameraSource& source, const std::string& reason) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "ingest_state");
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, source.spec.camera_key.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source.spec.source_id);
  json_builder_set_member_name(b, "state");
  json_builder_add_string_value(b, state_name(source.state));
  json_builder_set_member_name(b, "reconnects");
  json_builder_add_int_value(b, source.reconnects);
  if (!reason.empty()) {
    json_builder_set_member_name(b, "reason");
    json_builder_add_string_value(b, redact_uris(reason).c_str());
  }
  json_builder_end_object(b);
  emit_json(b);
}

void emit_stats(CameraSource& source) {
  const gint64 now_us = g_get_monotonic_time();
  const gint64 buffers = __atomic_load_n(&source.buffers_total, __ATOMIC_RELAXED);
  const gint64 bytes = __atomic_load_n(&source.bytes_total, __ATOMIC_RELAXED);
  double fps = 0, kbps = 0, elapsed = 0;
  if (source.prev_stats_us > 0 && now_us > source.prev_stats_us) {
    elapsed = (now_us - source.prev_stats_us) / 1e6;
    fps = (buffers - source.prev_buffers) / elapsed;
    kbps = ((bytes - source.prev_bytes) * 8.0 / 1000.0) / elapsed;
  }
  source.prev_buffers = buffers;
  source.prev_bytes = bytes;
  source.prev_stats_us = now_us;

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "ingest_stats");
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, source.spec.camera_key.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source.spec.source_id);
  json_builder_set_member_name(b, "state");
  json_builder_add_string_value(b, state_name(source.state));
  json_builder_set_member_name(b, "codec");
  json_builder_add_string_value(b, source.codec.c_str());
  json_builder_set_member_name(b, "fps");
  json_builder_add_double_value(b, std::round(fps * 10) / 10);
  json_builder_set_member_name(b, "kbps");
  json_builder_add_double_value(b, std::round(kbps));
  json_builder_set_member_name(b, "reconnects");
  json_builder_add_int_value(b, source.reconnects);
  json_builder_set_member_name(b, "last_frame_age_ms");
  if (source.last_buffer_us > 0) {
    json_builder_add_int_value(b, (now_us - source.last_buffer_us) / 1000);
  } else {
    json_builder_add_int_value(b, -1);
  }
  // Decode is shared, so its rate is a per-camera property, not per-branch.
  // decode_fps well below fps means the decoder is dropping — the first thing
  // to look at when a Workflow reports missing frames.
  json_builder_set_member_name(b, "decoding");
  json_builder_add_boolean_value(b, source.nvmm_tee != nullptr);
  if (source.nvmm_tee) {
    const gint64 decoded = __atomic_load_n(&source.decoded_frames, __ATOMIC_RELAXED);
    double decode_fps = 0;
    if (elapsed > 0) decode_fps = (decoded - source.prev_decoded_frames) / elapsed;
    source.prev_decoded_frames = decoded;
    json_builder_set_member_name(b, "decode_fps");
    json_builder_add_double_value(b, std::round(decode_fps * 10) / 10);
    const gint64 preview_frames = __atomic_load_n(&source.preview_frames, __ATOMIC_RELAXED);
    const double preview_fps = elapsed > 0 ? (preview_frames - source.prev_preview_frames) / elapsed : 0;
    source.prev_preview_frames = preview_frames;
    if (g_getenv("EDGE_MEDIA_DIAGNOSTICS") && elapsed > 0) {
      log_line(source.spec.camera_key, "media-rates input_fps=" + std::to_string(fps) +
          " nvmm_fps=" + std::to_string(decode_fps) + " h264_fps=" + std::to_string(preview_fps));
    }
  }
  if (!source.last_error.empty()) {
    json_builder_set_member_name(b, "last_error");
    json_builder_add_string_value(b, source.last_error.c_str());
  }
  // evidence:false with a non-empty evidence_dir configured means the leg
  // failed (see fail_evidence) — distinguishable from "recording was never
  // requested for this camera" only by cross-referencing the add_camera the
  // Agent sent, which is why evidence_segments (cumulative, so it visibly
  // stops moving on failure too) is reported alongside rather than instead.
  json_builder_set_member_name(b, "evidence");
  json_builder_add_boolean_value(b, source.evidence_sink != nullptr);
  json_builder_set_member_name(b, "evidence_segments");
  json_builder_add_int_value(b, __atomic_load_n(&source.evidence_segments, __ATOMIC_RELAXED));
  json_builder_set_member_name(b, "snapshots");
  json_builder_add_boolean_value(b, source.snapshot_sink != nullptr);
  json_builder_set_member_name(b, "snapshots_written");
  json_builder_add_int_value(b, __atomic_load_n(&source.snapshots_written, __ATOMIC_RELAXED));
  json_builder_end_object(b);
  emit_json(b);
}

// --- pipeline construction ---------------------------------------------------

GstPadProbeReturn monitor_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto* source = static_cast<CameraSource*>(user_data);
  if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) {
    GstBuffer* buffer = GST_PAD_PROBE_INFO_BUFFER(info);
    __atomic_add_fetch(&source->buffers_total, 1, __ATOMIC_RELAXED);
    __atomic_add_fetch(&source->bytes_total, static_cast<gint64>(gst_buffer_get_size(buffer)), __ATOMIC_RELAXED);
    __atomic_store_n(&source->last_buffer_us, g_get_monotonic_time(), __ATOMIC_RELAXED);
  }
  return GST_PAD_PROBE_OK;
}

// Accept only H.264/H.265 video streams from the RTSP SDP; rejecting audio
// here keeps rtspsrc from creating pads this pipeline would leave unlinked.
gboolean select_stream(GstElement*, guint, GstCaps* caps, gpointer user_data) {
  auto* source = static_cast<CameraSource*>(user_data);
  const GstStructure* structure = gst_caps_get_structure(caps, 0);
  const gchar* media = gst_structure_get_string(structure, "media");
  const gchar* encoding = gst_structure_get_string(structure, "encoding-name");
  if (!media || std::strcmp(media, "video") != 0) return FALSE;
  if (!encoding) return FALSE;
  if (std::strcmp(encoding, "H264") == 0 || std::strcmp(encoding, "H265") == 0) return TRUE;
  log_line(source->spec.camera_key, std::string("ignoring unsupported encoding ") + encoding);
  return FALSE;
}

void source_pad_added(GstElement* rtspsrc, GstPad* pad, gpointer user_data) {
  auto* source = static_cast<CameraSource*>(user_data);
  GstCaps* caps = gst_pad_get_current_caps(pad);
  if (!caps) caps = gst_pad_query_caps(pad, nullptr);
  if (!caps) return;
  const GstStructure* structure = gst_caps_get_structure(caps, 0);
  const gchar* encoding = structure ? gst_structure_get_string(structure, "encoding-name") : nullptr;
  std::string codec;
  const char* depay_factory = nullptr;
  const char* parse_factory = nullptr;
  if (encoding && std::strcmp(encoding, "H264") == 0) {
    codec = "h264"; depay_factory = "rtph264depay"; parse_factory = "h264parse";
  } else if (encoding && std::strcmp(encoding, "H265") == 0) {
    codec = "h265"; depay_factory = "rtph265depay"; parse_factory = "h265parse";
  }
  gst_caps_unref(caps);
  if (!depay_factory) return;  // select_stream should have filtered already

  GstElement* bin = GST_ELEMENT(gst_element_get_parent(rtspsrc));
  if (!bin) return;

  GstElement* depay = gst_element_factory_make(depay_factory, nullptr);
  GstElement* parse = gst_element_factory_make(parse_factory, nullptr);
  // The tee must carry ONE canonical encoded format, chosen up front rather
  // than negotiated. Left to negotiate, h264parse settles on whatever the
  // first consumer accepts — the monitor fakesink accepts anything, so it
  // picked avc, and a decode leg added later could not link at all
  // ("no common format"): nvv4l2decoder only accepts byte-stream/au.
  // byte-stream is also the format that makes mid-stream joining work, since
  // config-interval=-1 repeats SPS/PPS inline. Consumers that need avc
  // (Phase 4's mp4 evidence) convert in their own leg.
  GstElement* caps_filter = gst_element_factory_make("capsfilter", nullptr);
  if (!depay || !parse || !caps_filter) {
    log_line(source->spec.camera_key, std::string("missing GStreamer element: ") + depay_factory);
    for (GstElement* e : {depay, parse, caps_filter}) if (e) gst_object_unref(e);
    gst_object_unref(bin);
    return;
  }
  // Periodic SPS/PPS so late-attaching consumers (Phase 2 branches, Phase 4
  // evidence segments) can decode from any point without renegotiating the
  // upstream session.
  g_object_set(parse, "config-interval", -1, nullptr);
  GstCaps* encoded_caps = gst_caps_new_simple(
      codec == "h264" ? "video/x-h264" : "video/x-h265",
      "stream-format", G_TYPE_STRING, "byte-stream",
      "alignment", G_TYPE_STRING, "au", nullptr);
  g_object_set(caps_filter, "caps", encoded_caps, nullptr);
  gst_caps_unref(encoded_caps);

  gst_bin_add_many(GST_BIN(bin), depay, parse, caps_filter, nullptr);
  if (!gst_element_link_many(depay, parse, caps_filter, nullptr)) {
    log_line(source->spec.camera_key, "failed to link depay -> parse -> capsfilter");
    gst_object_unref(bin);
    return;
  }
  GstPad* depay_sink = gst_element_get_static_pad(depay, "sink");
  if (gst_pad_link(pad, depay_sink) != GST_PAD_LINK_OK) {
    log_line(source->spec.camera_key, "failed to link rtspsrc pad to depayloader");
    gst_object_unref(depay_sink);
    gst_object_unref(bin);
    return;
  }
  gst_object_unref(depay_sink);

  // The bin's ghost src pad was created targetless; point it at the
  // capsfilter output now so data reaches the persistent pipeline-level tee
  // in the canonical byte-stream format.
  GstPad* ghost = gst_element_get_static_pad(bin, "src");
  GstPad* filter_out = gst_element_get_static_pad(caps_filter, "src");
  const gboolean targeted = gst_ghost_pad_set_target(GST_GHOST_PAD(ghost), filter_out);
  gst_object_unref(filter_out);
  gst_object_unref(ghost);
  if (!targeted) {
    log_line(source->spec.camera_key, "failed to target ghost pad at the encoded capsfilter");
    gst_object_unref(bin);
    return;
  }

  // Stats probe sits on the parse src pad: buffers there are frame-shaped
  // (access-unit aligned) so the counter approximates encoded FPS.
  GstPad* parse_src = gst_element_get_static_pad(parse, "src");
  gst_pad_add_probe(parse_src, GST_PAD_PROBE_TYPE_BUFFER, monitor_probe, source, nullptr);
  gst_object_unref(parse_src);

  gst_element_sync_state_with_parent(depay);
  gst_element_sync_state_with_parent(parse);
  gst_element_sync_state_with_parent(caps_filter);

  source->codec = codec;
  source->state = SourceState::Streaming;
  source->streaming_since_us = g_get_monotonic_time();
  emit_state(*source, "");
  log_line(source->spec.camera_key, "streaming (" + codec + ")");
  // The codec is only knowable here. Branches that asked for this camera
  // before it negotiated have been parked as pending legs; attach them now.
  // Also covers a reconnect that came back on a different codec, where
  // ensure_decode rebuilds the decoder for the new one.
  if (g_manager) attach_pending_legs(*g_manager, *source);
  gst_object_unref(bin);
}

std::string bin_name_for(const CameraSource& source) {
  // camera_key may contain characters GStreamer object names dislike; the
  // sequence suffix alone guarantees uniqueness across rebuilds.
  return "ingest-src-" + std::to_string(source.bin_seq);
}

// Carries a camera identity from a streaming thread to the main loop.
struct EosContext {
  Manager* manager;
  std::string camera_key;
};

gboolean handle_source_eos(gpointer user_data) {
  auto* ctx = static_cast<EosContext*>(user_data);
  Manager& manager = *ctx->manager;
  if (manager.shutting_down) return G_SOURCE_REMOVE;
  auto it = manager.sources.find(ctx->camera_key);
  if (it == manager.sources.end()) return G_SOURCE_REMOVE;
  CameraSource& source = *it->second;
  if (source.state == SourceState::Streaming || source.state == SourceState::Connecting) {
    schedule_reconnect(manager, source, "upstream closed the session (EOS)");
  }
  return G_SOURCE_REMOVE;
}

// tee_sink_event_probe stops a dying camera from taking the process with it.
//
// When an RTSP session drops, rtspsrc emits EOS. Left alone that EOS travels
// the tee to every sink, and once ALL sinks are EOS the pipeline posts EOS on
// the bus — which for a single-camera Edge means one flaky camera terminates
// the whole ingest process and every other camera with it. The tee is a
// long-lived hub whose upstream source bins are replaceable, so EOS from one
// of them is a reconnect signal, not an end of stream.
//
// Dropping it also keeps decode and the attached branches alive across the
// gap: they simply stop receiving buffers until the source comes back.
// Reacting here rather than waiting for the stall tick makes recovery start
// immediately instead of up to kStallTimeoutSec later.
GstPadProbeReturn tee_sink_event_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  GstEvent* event = GST_PAD_PROBE_INFO_EVENT(info);
  if (!event || GST_EVENT_TYPE(event) != GST_EVENT_EOS) return GST_PAD_PROBE_OK;
  auto* source = static_cast<CameraSource*>(user_data);
  if (g_manager) {
    // Probes run on a streaming thread; reconnect touches manager state that
    // only the main loop may mutate.
    g_idle_add_full(G_PRIORITY_DEFAULT, handle_source_eos,
                    new EosContext{g_manager, source->spec.camera_key},
                    [](gpointer data) { delete static_cast<EosContext*>(data); });
  }
  return GST_PAD_PROBE_DROP;
}

// ensure_camera_tee creates the camera's persistent pipeline-level tee and
// its monitor leg exactly once per camera lifetime. Workflow branches attach
// here; source-bin reconnects relink upstream without touching it.
bool ensure_camera_tee(Manager& manager, CameraSource& source) {
  if (source.tee) return true;
  const std::string name = "camera-" + std::to_string(source.spec.source_id) + "-" + std::to_string(++manager.bin_seq);
  GstElement* tee = gst_element_factory_make("tee", (name + "-tee").c_str());
  GstElement* queue = gst_element_factory_make("queue", (name + "-monitor-queue").c_str());
  GstElement* sink = gst_element_factory_make("fakesink", (name + "-monitor-sink").c_str());
  if (!tee || !queue || !sink) {
    log_line(source.spec.camera_key, "missing core GStreamer elements (tee/queue/fakesink)");
    for (GstElement* e : {tee, queue, sink}) if (e) gst_object_unref(e);
    return false;
  }
  // The monitor branch must never exert backpressure on ingest: leak oldest.
  g_object_set(queue, "leaky", 2 /* downstream */, "max-size-buffers", 3,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);
  g_object_set(sink, "sync", FALSE, "async", FALSE, nullptr);
  // Branches come and go; the tee must tolerate having only the monitor leg,
  // and unlinked request pads during a detach race.
  g_object_set(tee, "allow-not-linked", TRUE, nullptr);
  gst_bin_add_many(GST_BIN(manager.pipeline), tee, queue, sink, nullptr);
  if (!gst_element_link_many(tee, queue, sink, nullptr)) {
    log_line(source.spec.camera_key, "failed to link tee monitor branch");
    return false;
  }
  GstPad* tee_sink = gst_element_get_static_pad(tee, "sink");
  gst_pad_add_probe(tee_sink, GST_PAD_PROBE_TYPE_EVENT_DOWNSTREAM, tee_sink_event_probe, &source, nullptr);
  gst_object_unref(tee_sink);
  gst_element_sync_state_with_parent(tee);
  gst_element_sync_state_with_parent(queue);
  gst_element_sync_state_with_parent(sink);
  source.tee = tee;
  source.monitor_queue = queue;
  source.monitor_sink = sink;
  return true;
}

bool build_source_bin(Manager& manager, CameraSource& source) {
  if (!ensure_camera_tee(manager, source)) return false;
  source.bin_seq = ++manager.bin_seq;
  const std::string name = bin_name_for(source);
  GstElement* bin = gst_bin_new(name.c_str());
  GstElement* rtspsrc = gst_element_factory_make("rtspsrc", (name + "-rtspsrc").c_str());
  if (!bin || !rtspsrc) {
    log_line(source.spec.camera_key, "missing core GStreamer elements (rtspsrc)");
    for (GstElement* e : {bin, rtspsrc}) if (e) gst_object_unref(e);
    return false;
  }

  // TCP-only transport: deterministic ordering, one socket per camera, and
  // NAT/firewall friendly. latency bounds the jitter buffer; timestamps are
  // normalized onto the shared pipeline clock.
  g_object_set(rtspsrc,
               "location", source.spec.uri.c_str(),
               "protocols", 0x4 /* GST_RTSP_LOWER_TRANS_TCP */,
               "latency", source.spec.latency_ms,
               "do-rtsp-keep-alive", TRUE,
               "tcp-timeout", static_cast<guint64>(kStallTimeoutSec) * G_USEC_PER_SEC,
               nullptr);
  g_signal_connect(rtspsrc, "select-stream", G_CALLBACK(select_stream), &source);
  g_signal_connect(rtspsrc, "pad-added", G_CALLBACK(source_pad_added), &source);

  gst_bin_add(GST_BIN(bin), rtspsrc);
  gst_element_add_pad(bin, gst_ghost_pad_new_no_target("src", GST_PAD_SRC));

  source.bin = bin;
  source.codec.clear();
  source.buffers_total = source.bytes_total = 0;
  source.prev_buffers = source.prev_bytes = 0;
  source.prev_stats_us = 0;
  source.last_buffer_us = 0;
  source.streaming_since_us = 0;

  gst_bin_add(GST_BIN(manager.pipeline), bin);
  GstPad* bin_src = gst_element_get_static_pad(bin, "src");
  GstPad* tee_sink = gst_element_get_static_pad(source.tee, "sink");
  const bool linked = gst_pad_link(bin_src, tee_sink) == GST_PAD_LINK_OK;
  gst_object_unref(bin_src);
  gst_object_unref(tee_sink);
  if (!linked || !gst_element_sync_state_with_parent(bin)) {
    log_line(source.spec.camera_key, "source bin failed to link or reach pipeline state");
    gst_element_set_state(bin, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), bin);
    source.bin = nullptr;
    return false;
  }
  // Multiple live sources are added while the parent pipeline can still be in
  // its asynchronous PAUSED -> PLAYING transition. sync_state_with_parent()
  // then copies the parent's intermediate state: the first rtspsrc receives
  // PLAY, but a later source can complete SETUP and remain PAUSED forever.
  // The manager pipeline is intentionally long-lived and PLAYING before it
  // accepts add_camera operations, so explicitly drive every newly attached
  // source bin to the final state. This is idempotent for sources that already
  // inherited PLAYING and closes the multi-camera state-transition race.
  if (gst_element_set_state(bin, GST_STATE_PLAYING) == GST_STATE_CHANGE_FAILURE) {
    log_line(source.spec.camera_key, "source bin failed to enter PLAYING state");
    gst_element_set_state(bin, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), bin);
    source.bin = nullptr;
    return false;
  }
  return true;
}

// teardown_source_bin replaces only the upstream half; the camera tee and
// every attached branch leg stay untouched (reconnects are invisible to
// branches — they just see a gap in buffers).
void teardown_source_bin(Manager& manager, CameraSource& source) {
  if (!source.bin) return;
  GstPad* bin_src = gst_element_get_static_pad(source.bin, "src");
  GstPad* peer = gst_pad_get_peer(bin_src);
  if (peer) {
    gst_pad_unlink(bin_src, peer);
    gst_object_unref(peer);
  }
  gst_object_unref(bin_src);
  gst_element_set_state(source.bin, GST_STATE_NULL);
  gst_bin_remove(GST_BIN(manager.pipeline), source.bin);  // drops pipeline's ref
  source.bin = nullptr;
}

// decode_probe counts frames leaving the decoder. Runs on the decoder's
// streaming thread, so the counter is atomic and the stats tick only reads it.
GstPadProbeReturn decode_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) {
    __atomic_add_fetch(&static_cast<CameraSource*>(user_data)->decoded_frames, 1, __ATOMIC_RELAXED);
  }
  return GST_PAD_PROBE_OK;
}

void teardown_decode(Manager& manager, CameraSource& source);
// Defined below with the snapshot machinery; teardown_decode must be able to
// drop the JPEG ring first, since it hangs off the NVMM tee decode owns.
void teardown_snapshot_leg(Manager& manager, CameraSource& source);

// ensure_decode builds the camera's single shared decode chain. Decoding once
// per camera — not once per Workflow — is the whole point of single ingest:
// hardware decoder sessions are a scarcer resource than RTSP sockets, and two
// Workflows watching one camera must cost one decode.
//
// Returns false when decode cannot exist *yet* (codec still unnegotiated),
// which is not an error: source_pad_added calls again once the codec is known.
bool ensure_decode(Manager& manager, CameraSource& source) {
  // MVS already enters the topology as raw NVMM frames; there is no encoded
  // tee and no decoder to build.
  if (source.spec.source_kind == "mvs") return source.nvmm_tee != nullptr;
  if (source.nvmm_tee && source.decode_codec == source.codec) return true;
  if (source.codec.empty()) return false;  // caller retries after negotiation
  // A codec change can only come from a rebind or a camera reconfigured behind
  // the same URI. The decoder is codec-specific, so rebuild rather than feed
  // H.265 into an H.264 session.
  if (source.nvmm_tee) {
    log_line(source.spec.camera_key,
             "codec changed " + source.decode_codec + " -> " + source.codec + ", rebuilding decode");
    teardown_decode(manager, source);
  }

  const std::string name = "camera-" + std::to_string(source.spec.source_id) + "-decode";
  GstElement* in_queue = gst_element_factory_make("queue", (name + "-in-queue").c_str());
  GstElement* decoder = gst_element_factory_make("nvv4l2decoder", (name + "-decoder").c_str());
  GstElement* out_queue = gst_element_factory_make("queue", (name + "-out-queue").c_str());
  GstElement* tee = gst_element_factory_make("tee", (name + "-nvmm-tee").c_str());
  if (!in_queue || !decoder || !out_queue || !tee) {
    log_line(source.spec.camera_key, "missing GStreamer elements for decode (nvv4l2decoder/queue/tee)");
    for (GstElement* e : {in_queue, decoder, out_queue, tee}) if (e) gst_object_unref(e);
    return false;
  }

  // Input side is encoded host memory: leak oldest so a decoder hiccup can
  // never push back into the tee and stall evidence/preview or other cameras.
  g_object_set(in_queue, "leaky", 2 /* downstream */,
               "max-size-buffers", kDecodeInputQueueBuffers,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);
  // enable-max-performance keeps the decoder clocks up rather than letting
  // them drop between frames, which on Orin otherwise shows up as jittery
  // frame delivery under light load.
  // discard-corrupted-frames matters after every reconnect: the first frames
  // off a resumed stream are routinely partial, and feeding them downstream
  // produces smeared frames that inference would happily detect on.
  g_object_set(decoder,
               "enable-max-performance", TRUE,
               "discard-corrupted-frames", TRUE,
               "num-extra-surfaces", kDecoderExtraSurfaces,
               nullptr);
  // Output side holds NVMM surfaces; keep it shallow for the same reason the
  // branch legs are shallow.
  g_object_set(out_queue, "leaky", 2,
               "max-size-buffers", kNvmmLegQueueBuffers,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);
  // Branches come and go, and between the last detach and the next attach the
  // NVMM tee legitimately has no consumer at all.
  g_object_set(tee, "allow-not-linked", TRUE, nullptr);

  gst_bin_add_many(GST_BIN(manager.pipeline), in_queue, decoder, out_queue, tee, nullptr);
  if (!gst_element_link_many(in_queue, decoder, out_queue, tee, nullptr)) {
    log_line(source.spec.camera_key, "failed to link decode chain");
    for (GstElement* e : {in_queue, decoder, out_queue, tee}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    return false;
  }

  // Reach PLAYING *before* joining the live tee. Linking first leaves a window
  // where the tee pushes into an element still in NULL, which returns
  // GST_FLOW_FLUSHING; the tee propagates that upstream and stops rtspsrc's
  // streaming task, and the camera never recovers on its own. The window is
  // one buffer wide (40 ms at 25 fps), so it hits intermittently and vanishes
  // under GST_DEBUG — which is exactly how it hid during Phase 2.
  for (GstElement* e : {in_queue, decoder, out_queue, tee}) gst_element_sync_state_with_parent(e);

  GstPad* tee_pad = request_pad(source.tee, "src_%u");
  GstPad* in_sink = gst_element_get_static_pad(in_queue, "sink");
  const GstPadLinkReturn link_result =
      tee_pad ? gst_pad_link(tee_pad, in_sink) : GST_PAD_LINK_REFUSED;
  const bool linked = link_result == GST_PAD_LINK_OK;
  gst_object_unref(in_sink);
  if (!linked) {
    log_line(source.spec.camera_key,
             std::string("failed to attach decode chain to the encoded tee: ") +
                 (tee_pad ? gst_pad_link_get_name(link_result) : "no tee request pad"));
    if (tee_pad) {
      gst_element_release_request_pad(source.tee, tee_pad);
      gst_object_unref(tee_pad);
    }
    for (GstElement* e : {in_queue, decoder, out_queue, tee}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    return false;
  }

  source.decode_queue = in_queue;
  source.decoder = decoder;
  source.nvmm_queue = out_queue;
  source.nvmm_tee = tee;
  source.decode_tee_pad = tee_pad;
  source.decode_codec = source.codec;
  source.decoded_frames = source.prev_decoded_frames = 0;

  GstPad* decoder_src = gst_element_get_static_pad(decoder, "src");
  gst_pad_add_probe(decoder_src, GST_PAD_PROBE_TYPE_BUFFER, decode_probe, &source, nullptr);
  gst_object_unref(decoder_src);

  log_line(source.spec.camera_key, "shared decode ready (" + source.codec + " -> NVMM)");
  return true;
}

// teardown_decode releases the hardware decoder session. Only safe with no
// Workflow legs attached to the NVMM tee — callers guarantee that. The
// snapshot ring is this function's own responsibility, since it is the one
// consumer of that tee decode created rather than a branch.
void teardown_decode(Manager& manager, CameraSource& source) {
  if (!source.nvmm_tee) return;
  teardown_snapshot_leg(manager, source);
  if (source.decode_tee_pad) {
    GstPad* in_sink = gst_element_get_static_pad(source.decode_queue, "sink");
    gst_pad_unlink(source.decode_tee_pad, in_sink);
    gst_object_unref(in_sink);
    if (source.tee) gst_element_release_request_pad(source.tee, source.decode_tee_pad);
    gst_object_unref(source.decode_tee_pad);
    source.decode_tee_pad = nullptr;
  }
  for (GstElement* e : {source.decode_queue, source.decoder, source.nvmm_queue, source.nvmm_tee}) {
    if (!e) continue;
    gst_element_set_state(e, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), e);
  }
  source.decode_queue = source.decoder = source.nvmm_queue = source.nvmm_tee = nullptr;
  source.decode_codec.clear();
  log_line(source.spec.camera_key, "shared decode released");
}

// --- evidence recording -------------------------------------------------------
//
// Rolling encoded segments straight off the camera's shared tee — no re-encode,
// no decode, and critically no second RTSP session: v1's evidence recorder
// opened its own ffmpeg RTSP reader per camera, which is exactly the
// duplicate-connection problem single ingest exists to eliminate. This taps
// the same tee every other consumer uses.

// prune_evidence_dir enforces the rolling-buffer quota by hand.
//
// splitmuxsink's own max-files property is documented to delete old files
// once the limit is reached, but that turns out not to hold once a
// format-location signal handler is supplying filenames: verified live with a
// minimal repro (max-files=3, a trivial format-location callback) — 12
// segments accumulated over 12 seconds with none ever deleted. Evidence needs
// filenames the Agent's existing selection logic understands (Unix-epoch
// seconds, matching v1), which requires the signal, so the property cannot be
// relied on here; this replaces it.
//
// Safe to call every time a new segment is about to be named: the file being
// named does not exist yet, so it can never be the one pruned.
void prune_evidence_dir(const std::string& dir, guint max_files) {
  if (max_files == 0) return;  // 0 means unbounded, matching the gst property's own convention
  GError* error = nullptr;
  GDir* handle = g_dir_open(dir.c_str(), 0, &error);
  if (!handle) {
    g_clear_error(&error);
    return;
  }
  std::vector<std::pair<gint64, std::string>> segments;  // (epoch, full path)
  const gchar* name;
  while ((name = g_dir_read_name(handle)) != nullptr) {
    const std::string filename(name);
    if (filename.size() < 4 || filename.compare(filename.size() - 3, 3, ".ts") != 0) continue;
    gchar* end = nullptr;
    const gint64 epoch = g_ascii_strtoll(filename.c_str(), &end, 10);
    if (end != filename.c_str() + filename.size() - 3) continue;  // not a plain "<digits>.ts"
    segments.emplace_back(epoch, dir + "/" + filename);
  }
  g_dir_close(handle);
  if (segments.size() <= max_files) return;
  std::sort(segments.begin(), segments.end());  // oldest (lowest epoch) first
  const size_t excess = segments.size() - max_files;
  for (size_t i = 0; i < excess; ++i) g_remove(segments[i].second.c_str());
}

// evidence_format_location names each new segment file. Filenames are the
// segment's own wall-clock second — matching the Agent's existing
// (Unix-epoch).ts convention — so the assembly logic that selects a window and
// derives a seek offset from a filename works unchanged regardless of which
// runtime wrote the segment.
gchar* evidence_format_location(GstElement*, guint /*fragment_id*/, gpointer user_data) {
  auto* source = static_cast<CameraSource*>(user_data);
  const guint max_files =
      source->evidence_max_files > 0 ? source->evidence_max_files : kEvidenceDefaultMaxFiles;
  prune_evidence_dir(source->evidence_dir, max_files);
  const gint64 epoch_seconds = g_get_real_time() / G_USEC_PER_SEC;
  __atomic_add_fetch(&source->evidence_segments, 1, __ATOMIC_RELAXED);
  return g_strdup_printf("%s/%" G_GINT64_FORMAT ".ts", source->evidence_dir.c_str(), epoch_seconds);
}

// ensure_evidence_leg builds the camera's rolling evidence buffer exactly once
// per camera lifetime. A no-op when evidence_dir is empty (the Agent has not
// requested recording for this camera) or the leg already exists, so callers
// can call it unconditionally on every add_camera without worrying about
// rebuilding a healthy leg.
bool ensure_evidence_leg(Manager& manager, CameraSource& source) {
  if (source.evidence_sink) return true;
  if (source.evidence_dir.empty() || !source.tee) return false;

  // The Agent computes and would normally create this directory, but under
  // v2 it never runs anything that touches the filesystem for evidence — the
  // native side is the sole writer, so it is the one that must ensure the
  // directory exists.
  if (g_mkdir_with_parents(source.evidence_dir.c_str(), 0700) != 0 && errno != EEXIST) {
    log_line(source.spec.camera_key, "could not create evidence directory " + source.evidence_dir);
    return false;
  }

  const std::string name = "camera-" + std::to_string(source.spec.source_id) + "-evidence";
  GstElement* queue = gst_element_factory_make("queue", (name + "-queue").c_str());
  GstElement* sink = gst_element_factory_make("splitmuxsink", (name + "-sink").c_str());
  if (!queue || !sink) {
    log_line(source.spec.camera_key, "missing GStreamer elements for evidence (queue/splitmuxsink)");
    for (GstElement* e : {queue, sink}) if (e) gst_object_unref(e);
    return false;
  }

  // Encoded, host-memory buffers: leak oldest so a slow disk can never
  // backpressure the tee and stall ingest, decode, or a Workflow branch.
  g_object_set(queue, "leaky", 2, "max-size-buffers", kEvidenceQueueBuffers,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);

  // mpegtsmux needs no finalization step on an interrupted write (unlike
  // mp4mux's moov atom), so a killed process never leaves a corrupt segment in
  // the rolling buffer — matching v1's choice of .ts for the same reason.
  // NOT setting max-files here: it stops pruning once format-location supplies
  // filenames (see prune_evidence_dir), so it would be dead configuration that
  // misleads a future reader into thinking GStreamer is enforcing the quota.
  g_object_set(sink,
               "muxer-factory", "mpegtsmux",
               "max-size-time", kEvidenceSegmentSeconds * GST_SECOND,
               nullptr);
  g_signal_connect(sink, "format-location", G_CALLBACK(evidence_format_location), &source);

  gst_bin_add_many(GST_BIN(manager.pipeline), queue, sink, nullptr);
  if (!gst_element_link(queue, sink)) {
    log_line(source.spec.camera_key, "failed to link evidence leg");
    for (GstElement* e : {queue, sink}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    return false;
  }

  // PLAYING before joining the live tee — the same ordering fixed for decode
  // and branch legs: linking first leaves a window where the tee pushes into
  // an element still in NULL, which stops the camera's streaming task.
  gst_element_sync_state_with_parent(queue);
  gst_element_sync_state_with_parent(sink);

  GstPad* tee_pad = request_pad(source.tee, "src_%u");
  GstPad* queue_sink = gst_element_get_static_pad(queue, "sink");
  const bool linked = tee_pad && gst_pad_link(tee_pad, queue_sink) == GST_PAD_LINK_OK;
  gst_object_unref(queue_sink);
  if (!linked) {
    log_line(source.spec.camera_key, "failed to attach evidence leg to the encoded tee");
    if (tee_pad) {
      gst_element_release_request_pad(source.tee, tee_pad);
      gst_object_unref(tee_pad);
    }
    for (GstElement* e : {queue, sink}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    return false;
  }

  source.evidence_queue = queue;
  source.evidence_sink = sink;
  source.evidence_tee_pad = tee_pad;
  log_line(source.spec.camera_key, "evidence recording started (" + source.evidence_dir + ")");
  return true;
}

void teardown_evidence(Manager& manager, CameraSource& source) {
  if (!source.evidence_sink) return;
  if (source.evidence_tee_pad) {
    GstPad* queue_sink = gst_element_get_static_pad(source.evidence_queue, "sink");
    gst_pad_unlink(source.evidence_tee_pad, queue_sink);
    gst_object_unref(queue_sink);
    if (source.tee) gst_element_release_request_pad(source.tee, source.evidence_tee_pad);
    gst_object_unref(source.evidence_tee_pad);
    source.evidence_tee_pad = nullptr;
  }
  for (GstElement* e : {source.evidence_queue, source.evidence_sink}) {
    if (!e) continue;
    gst_element_set_state(e, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), e);
  }
  source.evidence_queue = source.evidence_sink = nullptr;
  log_line(source.spec.camera_key, "evidence recording stopped");
}

// --- exact-frame snapshots ----------------------------------------------------

// snapshot_new_sample keeps the most recent decoded frames as JPEGs. Runs on
// the appsink's streaming thread.
GstFlowReturn snapshot_new_sample(GstAppSink* sink, gpointer user_data) {
  auto* source = static_cast<CameraSource*>(user_data);
  GstSample* sample = gst_app_sink_pull_sample(sink);
  if (!sample) return GST_FLOW_OK;
  GstBuffer* buffer = gst_sample_get_buffer(sample);
  GstMapInfo info;
  if (buffer && gst_buffer_map(buffer, &info, GST_MAP_READ)) {
    std::vector<guint8> jpeg(info.data, info.data + info.size);
    const GstClockTime pts = GST_BUFFER_PTS(buffer);
    gst_buffer_unmap(buffer, &info);
    std::lock_guard<std::mutex> lock(source->snapshot_mutex);
    source->snapshot_ring.emplace_back(pts, std::move(jpeg));
    while (source->snapshot_ring.size() > kSnapshotRingFrames) source->snapshot_ring.pop_front();
  }
  gst_sample_unref(sample);
  return GST_FLOW_OK;
}

// prune_snapshot_dir bounds the frames directory. Snapshots are written for
// every zone event, but only the ones whose Workflow logic actually requests
// evidence are ever claimed and deleted by the Agent; the rest would otherwise
// accumulate forever.
void prune_snapshot_dir(const std::string& dir, guint max_files) {
  if (max_files == 0 || dir.empty()) return;
  GError* error = nullptr;
  GDir* handle = g_dir_open(dir.c_str(), 0, &error);
  if (!handle) {
    g_clear_error(&error);
    return;
  }
  std::vector<std::pair<gint64, std::string>> frames;
  const gchar* name;
  while ((name = g_dir_read_name(handle)) != nullptr) {
    const std::string filename(name);
    if (filename.size() < 5 || filename.compare(filename.size() - 4, 4, ".jpg") != 0) continue;
    gchar* end = nullptr;
    const gint64 key = g_ascii_strtoll(filename.c_str(), &end, 10);
    if (end != filename.c_str() + filename.size() - 4) continue;
    frames.emplace_back(key, dir + "/" + filename);
  }
  g_dir_close(handle);
  if (frames.size() <= max_files) return;
  std::sort(frames.begin(), frames.end());
  const size_t excess = frames.size() - max_files;
  for (size_t i = 0; i < excess; ++i) g_remove(frames[i].second.c_str());
}

// write_snapshot_for_pts finds the buffered frame matching a detection and
// writes it out, returning the path (empty when no frame is available).
//
// The match is by presentation timestamp, which is the same clock the zone
// probe reads from NvDsFrameMeta.buf_pts — the mux carries the decoder's PTS
// through unchanged, so an exact hit is the normal case. Nearest-frame is
// accepted as a fallback rather than dropping the snapshot entirely, but the
// distance is reported so a systematic mismatch cannot hide.
std::string write_snapshot_for_pts(CameraSource& source, GstClockTime target_pts) {
  if (source.snapshot_dir.empty()) return "";
  std::vector<guint8> jpeg;
  GstClockTime chosen = GST_CLOCK_TIME_NONE;
  {
    std::lock_guard<std::mutex> lock(source.snapshot_mutex);
    if (source.snapshot_ring.empty()) return "";
    const std::pair<GstClockTime, std::vector<guint8>>* best = nullptr;
    GstClockTime best_delta = GST_CLOCK_TIME_NONE;
    for (const auto& entry : source.snapshot_ring) {
      if (!GST_CLOCK_TIME_IS_VALID(entry.first)) continue;
      const GstClockTime delta =
          entry.first > target_pts ? entry.first - target_pts : target_pts - entry.first;
      if (!best || delta < best_delta) {
        best = &entry;
        best_delta = delta;
      }
    }
    // Fall back to the newest frame when nothing carries a usable PTS at all.
    if (!best) best = &source.snapshot_ring.back();
    chosen = best->first;
    jpeg = best->second;
  }
  if (jpeg.empty()) return "";

  if (g_mkdir_with_parents(source.snapshot_dir.c_str(), 0700) != 0 && errno != EEXIST) {
    log_line(source.spec.camera_key, "could not create snapshot directory " + source.snapshot_dir);
    return "";
  }
  prune_snapshot_dir(source.snapshot_dir, kSnapshotMaxFiles);

  gchar* path = g_strdup_printf("%s/%" G_GUINT64_FORMAT ".jpg", source.snapshot_dir.c_str(),
                                static_cast<guint64>(target_pts));
  const std::string result(path);
  g_free(path);
  // Write to a temp name and rename: the Agent may be scanning this directory
  // concurrently, and a half-written JPEG would fail its validation for no
  // real reason.
  const std::string temporary = result + ".part";
  std::ofstream out(temporary, std::ios::binary | std::ios::trunc);
  if (!out) {
    log_line(source.spec.camera_key, "could not write snapshot to " + source.snapshot_dir);
    return "";
  }
  out.write(reinterpret_cast<const char*>(jpeg.data()), static_cast<std::streamsize>(jpeg.size()));
  out.close();
  if (!out || g_rename(temporary.c_str(), result.c_str()) != 0) {
    g_remove(temporary.c_str());
    log_line(source.spec.camera_key, "could not finalise snapshot in " + source.snapshot_dir);
    return "";
  }
  __atomic_add_fetch(&source.snapshots_written, 1, __ATOMIC_RELAXED);
  if (GST_CLOCK_TIME_IS_VALID(chosen) && chosen != target_pts) {
    log_line(source.spec.camera_key,
             "snapshot matched a neighbouring frame (off by " +
                 std::to_string(static_cast<gint64>(chosen > target_pts ? chosen - target_pts
                                                                        : target_pts - chosen) /
                                GST_MSECOND) +
                 " ms)");
  }
  return result;
}

// ensure_snapshot_leg attaches the JPEG ring to the camera's decoded output.
// Only a branch with zones can produce an event that needs a snapshot, so this
// is built on demand rather than encoding every decoded frame of every camera
// for the whole life of the process.
bool ensure_snapshot_leg(Manager& manager, CameraSource& source) {
  if (source.snapshot_sink) return true;
  if (!source.nvmm_tee || source.evidence_dir.empty()) return false;

  const std::string name = "camera-" + std::to_string(source.spec.source_id) + "-snapshot";
  GstElement* queue = gst_element_factory_make("queue", (name + "-queue").c_str());
  GstElement* encoder = gst_element_factory_make("nvjpegenc", (name + "-jpegenc").c_str());
  GstElement* sink = gst_element_factory_make("appsink", (name + "-sink").c_str());
  if (!queue || !encoder || !sink) {
    log_line(source.spec.camera_key, "missing GStreamer elements for snapshots (queue/nvjpegenc/appsink)");
    for (GstElement* e : {queue, encoder, sink}) if (e) gst_object_unref(e);
    return false;
  }

  // NVMM surfaces again: keep this shallow for the same reason branch legs are
  // (see kNvmmLegQueueBuffers) — buffers parked here are surfaces the decoder
  // cannot reuse.
  g_object_set(queue, "leaky", 2, "max-size-buffers", kNvmmLegQueueBuffers,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);
  // Drop rather than block if the ring is not drained: a snapshot is
  // best-effort evidence and must never backpressure decode.
  g_object_set(sink, "emit-signals", FALSE, "sync", FALSE, "max-buffers", 2, "drop", TRUE, nullptr);

  GstAppSinkCallbacks callbacks{};
  callbacks.new_sample = snapshot_new_sample;
  gst_app_sink_set_callbacks(GST_APP_SINK(sink), &callbacks, &source, nullptr);

  gst_bin_add_many(GST_BIN(manager.pipeline), queue, encoder, sink, nullptr);
  if (!gst_element_link_many(queue, encoder, sink, nullptr)) {
    log_line(source.spec.camera_key, "failed to link the snapshot leg");
    for (GstElement* e : {queue, encoder, sink}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    return false;
  }

  // PLAYING before joining the live tee, as everywhere else.
  for (GstElement* e : {queue, encoder, sink}) gst_element_sync_state_with_parent(e);

  GstPad* tee_pad = request_pad(source.nvmm_tee, "src_%u");
  GstPad* queue_sink = gst_element_get_static_pad(queue, "sink");
  const bool linked = tee_pad && gst_pad_link(tee_pad, queue_sink) == GST_PAD_LINK_OK;
  gst_object_unref(queue_sink);
  if (!linked) {
    log_line(source.spec.camera_key, "failed to attach the snapshot leg to the NVMM tee");
    if (tee_pad) {
      gst_element_release_request_pad(source.nvmm_tee, tee_pad);
      gst_object_unref(tee_pad);
    }
    for (GstElement* e : {queue, encoder, sink}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    return false;
  }

  source.snapshot_queue = queue;
  source.snapshot_encoder = encoder;
  source.snapshot_sink = sink;
  source.snapshot_tee_pad = tee_pad;
  source.snapshot_dir = source.evidence_dir + "/frames";
  log_line(source.spec.camera_key, "exact-frame snapshots ready");
  return true;
}

void teardown_snapshot_leg(Manager& manager, CameraSource& source) {
  if (!source.snapshot_sink) return;
  if (source.snapshot_tee_pad) {
    GstPad* queue_sink = gst_element_get_static_pad(source.snapshot_queue, "sink");
    gst_pad_unlink(source.snapshot_tee_pad, queue_sink);
    gst_object_unref(queue_sink);
    if (source.nvmm_tee) gst_element_release_request_pad(source.nvmm_tee, source.snapshot_tee_pad);
    gst_object_unref(source.snapshot_tee_pad);
    source.snapshot_tee_pad = nullptr;
  }
  for (GstElement* e : {source.snapshot_queue, source.snapshot_encoder, source.snapshot_sink}) {
    if (!e) continue;
    gst_element_set_state(e, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), e);
  }
  source.snapshot_queue = source.snapshot_encoder = source.snapshot_sink = nullptr;
  {
    std::lock_guard<std::mutex> lock(source.snapshot_mutex);
    source.snapshot_ring.clear();
  }
  log_line(source.spec.camera_key, "exact-frame snapshots stopped");
}

// --- WebRTC preview -----------------------------------------------------------
//
// One viewer is one `webrtcbin`, hung off the camera's *existing* encoded tee:
//
//   encoded tee -> queue -> h264parse -> rtph264pay -> capsfilter -> webrtcbin
//
// That is the whole reason preview costs no upstream connection: the tee is
// already there for evidence and decode, and a viewer is just one more request
// pad on it. v1 instead spawned an ffmpeg per viewer, each opening its own RTSP
// session to the camera — so three people watching one camera meant four
// upstream sessions.
//
// Per viewer rather than one shared payloader: each peer needs its own RTP
// sequence/SSRC space and its own DTLS/SRTP session, and a stalled viewer must
// not be able to perturb another's stream. Parsing and packetising cost a few
// percent of one core at 1080p30 — far below the isolation this buys, and
// nothing here touches the GPU on the passthrough path.
//
// Signalling is relayed by the Agent (stdin/stdout NDJSON) to the Backend and
// on to the browser; media never transits either. SDP carries only codec and
// ICE information — no RTSP URI, no credentials — but it goes through
// redact_uris() on the way out regardless, because the invariant is that
// nothing this process writes can contain a URI.

// A browser will not render anything until it receives an IDR, and an RTSP
// camera does not honour a downstream keyframe request, so time-to-first-frame
// on the passthrough path is bounded by the camera's own GOP (typically 1-4s).
// This is the price of not decoding; the transcode path below does not have it.
constexpr int kPreviewQueueBuffers = 30;
// Bounded so a forgotten tab cannot hold a session forever if every layer above
// fails to expire it. The Backend's idle/hard expiry is the real control.
constexpr int kPreviewMaxLifetimeSec = 30 * 60;

struct PreviewSession {
  std::string session_id;
  std::string camera_key;
  std::string mode{"raw"};
  std::string deployment_id;
  GstElement* queue{};
  GstElement* parse{};
  GstElement* pay{};
  GstElement* caps{};
  GstElement* webrtc{};
  GstPad* tee_pad{};       // request pad on the camera's encoded tee
  GstElement* tee{};       // the tee the pad came from (not owned)
  std::string state{"connecting"};
  gint64 started_us{};
  gint64 last_overlay_us{};
  // MVS preview: a directly-attached GigE camera that is not in the ingest
  // topology. Instead of a tee tap, the native MVS worker grabs frames and
  // pushes them into `appsrc`; the rest of the leg (encode -> pay -> webrtcbin)
  // is otherwise identical to the RTSP path.
  bool is_mvs{false};
  GstElement* appsrc{};
  GstElement* convert{};
  GstElement* scale{};
  GstElement* scaps{};
  GstElement* enc{};
};

// Signal handlers run on webrtcbin's own threads, where the PreviewSession may
// already have been destroyed by a stop_preview on the main loop. So a handler
// never dereferences the session: it carries its own copy of the id and a
// strong ref on the element, both released by the closure's destroy notify.
struct PreviewSignalCtx {
  std::string session_id;
  GstElement* webrtc{};    // strong ref
};

void preview_ctx_free(gpointer data, GClosure*) {
  auto* ctx = static_cast<PreviewSignalCtx*>(data);
  if (ctx->webrtc) gst_object_unref(ctx->webrtc);
  delete ctx;
}

PreviewSignalCtx* preview_ctx_new(const std::string& session_id, GstElement* webrtc) {
  auto* ctx = new PreviewSignalCtx();
  ctx->session_id = session_id;
  ctx->webrtc = GST_ELEMENT(gst_object_ref(webrtc));
  return ctx;
}

void emit_preview_state(const std::string& session_id, const std::string& state,
                        const std::string& reason) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "preview_state");
  json_builder_set_member_name(b, "session_id");
  json_builder_add_string_value(b, session_id.c_str());
  json_builder_set_member_name(b, "state");
  json_builder_add_string_value(b, state.c_str());
  if (!reason.empty()) {
    json_builder_set_member_name(b, "reason");
    json_builder_add_string_value(b, redact_uris(reason).c_str());
  }
  json_builder_end_object(b);
  emit_json(b);
}

void emit_preview_offer(const std::string& session_id, const std::string& camera_key,
                        const std::string& sdp) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "preview_offer");
  json_builder_set_member_name(b, "session_id");
  json_builder_add_string_value(b, session_id.c_str());
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, camera_key.c_str());
  json_builder_set_member_name(b, "sdp");
  json_builder_add_string_value(b, redact_uris(sdp).c_str());
  json_builder_end_object(b);
  emit_json(b);
}

void preview_on_ice_candidate(GstElement*, guint mline, gchar* candidate, gpointer user_data) {
  auto* ctx = static_cast<PreviewSignalCtx*>(user_data);
  log_line("", "preview session " + ctx->session_id + " Edge ICE candidate=" +
                   (candidate ? std::string(candidate) : std::string("<end>")));
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "preview_ice");
  json_builder_set_member_name(b, "session_id");
  json_builder_add_string_value(b, ctx->session_id.c_str());
  json_builder_set_member_name(b, "mline");
  json_builder_add_int_value(b, mline);
  json_builder_set_member_name(b, "candidate");
  json_builder_add_string_value(b, candidate ? candidate : "");
  json_builder_end_object(b);
  emit_json(b);
}

void preview_on_offer_created(GstPromise* promise, gpointer user_data) {
  auto* ctx = static_cast<PreviewSignalCtx*>(user_data);
  const GstStructure* reply = gst_promise_get_reply(promise);
  GstWebRTCSessionDescription* offer = nullptr;
  if (reply) gst_structure_get(reply, "offer", GST_TYPE_WEBRTC_SESSION_DESCRIPTION, &offer, nullptr);
  gst_promise_unref(promise);
  if (!offer) {
    emit_preview_state(ctx->session_id, "failed", "webrtcbin produced no offer");
    return;
  }

  GstPromise* local = gst_promise_new();
  g_signal_emit_by_name(ctx->webrtc, "set-local-description", offer, local);
  gst_promise_interrupt(local);
  gst_promise_unref(local);

  gchar* text = gst_sdp_message_as_text(offer->sdp);
  // camera_key is not available on this thread; the Agent already knows which
  // camera the session belongs to, so the offer carries the id alone.
  emit_preview_offer(ctx->session_id, "", text ? text : "");
  g_free(text);
  gst_webrtc_session_description_free(offer);
}

void preview_on_negotiation_needed(GstElement* webrtc, gpointer user_data) {
  auto* ctx = static_cast<PreviewSignalCtx*>(user_data);
  GstPromise* promise = gst_promise_new_with_change_func(
      preview_on_offer_created, ctx, nullptr);
  g_signal_emit_by_name(webrtc, "create-offer", nullptr, promise);
}

// The browser is the only side that can tell us the media actually arrived, so
// "streaming" here means the ICE transport came up — the closest the Edge can
// observe on its own.
void preview_on_ice_state(GstElement* webrtc, GParamSpec*, gpointer user_data) {
  auto* ctx = static_cast<PreviewSignalCtx*>(user_data);
  GstWebRTCICEConnectionState state;
  g_object_get(webrtc, "ice-connection-state", &state, nullptr);
  log_line("", "preview session " + ctx->session_id + " ICE state=" +
                   std::to_string(static_cast<int>(state)));
  switch (state) {
    case GST_WEBRTC_ICE_CONNECTION_STATE_CONNECTED:
    case GST_WEBRTC_ICE_CONNECTION_STATE_COMPLETED:
      emit_preview_state(ctx->session_id, "streaming", "");
      break;
    case GST_WEBRTC_ICE_CONNECTION_STATE_FAILED:
      emit_preview_state(ctx->session_id, "failed", "ICE negotiation failed");
      break;
    case GST_WEBRTC_ICE_CONNECTION_STATE_DISCONNECTED:
      emit_preview_state(ctx->session_id, "failed", "viewer disconnected");
      break;
    case GST_WEBRTC_ICE_CONNECTION_STATE_CLOSED:
      emit_preview_state(ctx->session_id, "closed", "");
      break;
    default:
      break;
  }
}

void teardown_preview(Manager& manager, PreviewSession& session);

// Defined after the mvs namespace (needs mvs::g_worker). Builds a standalone
// appsrc -> videoconvert -> x264enc -> rtph264pay -> webrtcbin leg for a
// directly-attached GigE camera and starts the MVS grab feed. `obj` is the
// start_preview op — it carries serial_number/device_ip/pixel_format.
bool build_mvs_preview_session(Manager& manager, JsonObject* obj, PreviewSession& session);
// Tells the MVS worker to stop grabbing and release the camera. No-op without
// the MVS SDK compiled in.
void mvs_stop_preview_feed();
bool build_mvs_ingest_source(Manager& manager, CameraSource& source, JsonObject* obj);
void teardown_mvs_ingest_source(Manager& manager, CameraSource& source);

// Preview is capped well below camera resolution: a viewer is watching in a
// browser panel, and encoding 2K or 4K per camera buys nothing visible while
// costing NVENC bandwidth that inference and evidence have better uses for.
constexpr int kPreviewMaxWidth = 1280;
constexpr int kPreviewMaxHeight = 720;
// ~1s at 30fps. Unlike the passthrough path we control the GOP here, so a
// viewer joining mid-stream waits about a second rather than however long the
// camera's own GOP happens to be.
constexpr guint kPreviewIdrInterval = 30;
constexpr guint kPreviewBitrate = 2000000;  // 2 Mbps, ample for 720p preview

GstPadProbeReturn preview_input_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto* source = static_cast<CameraSource*>(user_data);
  if ((GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) &&
      !source->preview_input_logged) {
    source->preview_input_logged = true;
    log_line(source->spec.camera_key, "preview received first NVMM frame");
  }
  return GST_PAD_PROBE_OK;
}

GstPadProbeReturn preview_output_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto* source = static_cast<CameraSource*>(user_data);
  if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)
    __atomic_add_fetch(&source->preview_frames, 1, __ATOMIC_RELAXED);
  if ((GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) &&
      !source->preview_output_logged) {
    source->preview_output_logged = true;
    log_line(source->spec.camera_key, "preview produced first H264 frame");
  }
  return GST_PAD_PROBE_OK;
}

// ensure_preview_transcode builds the shared H.265 -> H.264 preview source.
// Requires decode, which it does not build itself: callers hold the decision
// about whether this camera is allowed to occupy a decoder session.
bool ensure_preview_transcode(Manager& manager, CameraSource& source) {
  if (source.preview_tee) return true;
  if (!source.nvmm_tee) return false;

  const std::string name = "camera-" + std::to_string(source.spec.source_id) + "-preview-enc";
  GstElement* queue = gst_element_factory_make("queue", (name + "-queue").c_str());
  GstElement* convert = gst_element_factory_make("nvvideoconvert", (name + "-convert").c_str());
  GstElement* cpu_convert = gst_element_factory_make("videoconvert", (name + "-cpu-convert").c_str());
  GstElement* scale = gst_element_factory_make("videoscale", (name + "-scale").c_str());
  GstElement* caps = gst_element_factory_make("capsfilter", (name + "-caps").c_str());
  GstElement* encoder = gst_element_factory_make("nvv4l2h264enc", (name + "-h264enc").c_str());
  const bool hardware_encoder = encoder != nullptr;
  if (!encoder) encoder = gst_element_factory_make("x264enc", (name + "-x264enc").c_str());
  GstElement* parse = gst_element_factory_make("h264parse", (name + "-parse").c_str());
  GstElement* tee = gst_element_factory_make("tee", (name + "-tee").c_str());
  if (!queue || !convert || !cpu_convert || !scale || !caps || !encoder || !parse || !tee) {
    log_line(source.spec.camera_key,
             "missing GStreamer elements for preview transcode (nvvideoconvert/H.264 encoder)");
    for (GstElement* e : {queue, convert, cpu_convert, scale, caps, encoder, parse, tee})
      if (e) gst_object_unref(e);
    return false;
  }

  // NVMM surfaces: shallow and leaky, like every other consumer of the decoded
  // tee — a stalled encoder must drop frames rather than hoard surfaces the
  // decoder needs back.
  g_object_set(queue, "leaky", 2, "max-size-buffers", kNvmmLegQueueBuffers,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);

  // Orin Nano has no NVENC. In that case nvvideoconvert downloads the NVMM
  // surface to host memory, then ordinary videoconvert/videoscale negotiate
  // the browser-safe I420 format consumed by x264enc. Asking nvvideoconvert to
  // do the download, colour conversion, and scaling in one step produced a
  // valid WebRTC connection but no decodable media.
  GstCaps* scaled = gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING,
                                        hardware_encoder ? "NV12" : "I420",
                                        "width", G_TYPE_INT, kPreviewMaxWidth,
                                        "height", G_TYPE_INT, kPreviewMaxHeight, nullptr);
  if (hardware_encoder)
    gst_caps_set_features(scaled, 0, gst_caps_features_new("memory:NVMM", nullptr));
  g_object_set(caps, "caps", scaled, nullptr);
  gst_caps_unref(scaled);

  // insert-sps-pps matters as much here as config-interval does on the
  // passthrough path: without it a viewer joining between IDRs never receives
  // parameter sets and shows nothing at all.
  if (hardware_encoder) {
    g_object_set(encoder,
                 "bitrate", kPreviewBitrate,
                 "insert-sps-pps", TRUE,
                 "idrinterval", kPreviewIdrInterval,
                 "iframeinterval", kPreviewIdrInterval,
                 "maxperf-enable", TRUE,
                 nullptr);
  } else {
    g_object_set(encoder, "tune", 0x00000004, "speed-preset", 1,
                 "key-int-max", static_cast<guint>(kPreviewIdrInterval),
                 "bitrate", static_cast<guint>(kPreviewBitrate / 1000), "bframes", 0, nullptr);
  }
  g_object_set(parse, "config-interval", -1, nullptr);
  g_object_set(tee, "allow-not-linked", TRUE, nullptr);

  gst_bin_add_many(GST_BIN(manager.pipeline), queue, convert, cpu_convert, scale, caps, encoder,
                   parse, tee, nullptr);
  const bool chain_linked = hardware_encoder
      ? gst_element_link_many(queue, convert, caps, encoder, parse, tee, nullptr)
      : gst_element_link_many(queue, convert, cpu_convert, scale, caps, encoder, parse, tee,
                              nullptr);
  if (!chain_linked) {
    log_line(source.spec.camera_key, "failed to link the preview transcode leg");
    for (GstElement* e : {queue, convert, cpu_convert, scale, caps, encoder, parse, tee}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    return false;
  }

  // Match the proven standalone MVS preview ordering: downstream first. This
  // prevents the live NVMM tee from pushing into a half-transitioned encoder.
  for (GstElement* e : {tee, parse, encoder, caps, scale, cpu_convert, convert, queue})
    gst_element_sync_state_with_parent(e);

  GstPad* tee_pad = request_pad(source.nvmm_tee, "src_%u");
  GstPad* queue_sink = gst_element_get_static_pad(queue, "sink");
  const bool linked = tee_pad && gst_pad_link(tee_pad, queue_sink) == GST_PAD_LINK_OK;
  gst_object_unref(queue_sink);
  if (!linked) {
    log_line(source.spec.camera_key, "failed to attach the preview transcode leg to the NVMM tee");
    if (tee_pad) {
      gst_element_release_request_pad(source.nvmm_tee, tee_pad);
      gst_object_unref(tee_pad);
    }
    for (GstElement* e : {queue, convert, cpu_convert, scale, caps, encoder, parse, tee}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    return false;
  }

  source.preview_convert = convert;
  source.preview_cpu_convert = cpu_convert;
  source.preview_scale = scale;
  source.preview_encoder = encoder;
  source.preview_parse = parse;
  source.preview_tee = tee;
  source.preview_tee_pad = tee_pad;
  // queue and caps are reachable from the pipeline by name for teardown; keep
  // the handles that teardown needs on the source itself.
  g_object_set_data(G_OBJECT(tee), "preview-queue", queue);
  g_object_set_data(G_OBJECT(tee), "preview-caps", caps);
  source.preview_input_logged = false;
  source.preview_output_logged = false;
  GstPad* convert_sink = gst_element_get_static_pad(convert, "sink");
  gst_pad_add_probe(convert_sink, GST_PAD_PROBE_TYPE_BUFFER, preview_input_probe, &source, nullptr);
  gst_object_unref(convert_sink);
  GstPad* encoder_src = gst_element_get_static_pad(encoder, "src");
  gst_pad_add_probe(encoder_src, GST_PAD_PROBE_TYPE_BUFFER, preview_output_probe, &source, nullptr);
  gst_object_unref(encoder_src);
  log_line(source.spec.camera_key,
           std::string("preview transcode ready (") +
               (hardware_encoder ? "NVENC" : "x264 fallback") + ")");
  return true;
}

void teardown_preview_transcode(Manager& manager, CameraSource& source) {
  if (!source.preview_tee) return;
  GstElement* queue = GST_ELEMENT(g_object_get_data(G_OBJECT(source.preview_tee), "preview-queue"));
  GstElement* caps = GST_ELEMENT(g_object_get_data(G_OBJECT(source.preview_tee), "preview-caps"));
  if (source.preview_tee_pad) {
    if (queue) {
      GstPad* queue_sink = gst_element_get_static_pad(queue, "sink");
      gst_pad_unlink(source.preview_tee_pad, queue_sink);
      gst_object_unref(queue_sink);
    }
    if (source.nvmm_tee) gst_element_release_request_pad(source.nvmm_tee, source.preview_tee_pad);
    gst_object_unref(source.preview_tee_pad);
    source.preview_tee_pad = nullptr;
  }
  // Drain teardown from downstream to upstream. x264enc/webrtc can wait for
  // their downstream peer while changing state; nulling the input queue first
  // leaves that wait with no task able to complete it.
  for (GstElement* e : {source.preview_tee, source.preview_parse, source.preview_encoder,
                        caps, source.preview_scale, source.preview_cpu_convert,
                        source.preview_convert, queue}) {
    if (!e) continue;
    gst_element_set_state(e, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), e);
  }
  source.preview_convert = source.preview_cpu_convert = source.preview_scale = nullptr;
  source.preview_encoder = nullptr;
  source.preview_parse = source.preview_tee = nullptr;
  source.preview_input_logged = source.preview_output_logged = false;
  log_line(source.spec.camera_key, "preview transcode stopped");
}

// build_preview_session attaches one viewer to a camera's encoded tee. Returns
// false with the session already cleaned up on any failure, so a viewer that
// cannot be served never leaves half a leg on a healthy camera.
bool build_preview_session(Manager& manager, CameraSource& source, PreviewSession& session) {
  if (!source.tee && source.spec.source_kind != "mvs") {
    emit_preview_state(session.session_id, "failed", "camera has no stream yet");
    return false;
  }
  // The camera's codec is only known once RTSP has negotiated. Refusing here is
  // better than guessing H.264 and producing an SDP that describes a stream we
  // are not actually sending.
  if (source.codec.empty() && source.spec.source_kind != "mvs") {
    emit_preview_state(session.session_id, "failed", "camera codec not negotiated yet");
    return false;
  }
  // Which tee this viewer taps is the whole codec decision. H.264 cameras feed
  // the encoded tee directly — no decode, no encode, no GPU. Browsers do not
  // accept H.265 over WebRTC, so those cameras get the shared transcode leg
  // instead, which does cost a decoder and an encoder session but only once per
  // camera no matter how many people are watching.
  GstElement* feed_tee = nullptr;
  if (source.spec.source_kind == "mvs") {
    if (!ensure_preview_transcode(manager, source)) {
      emit_preview_state(session.session_id, "failed", "could not start MVS preview transcode");
      return false;
    }
    feed_tee = source.preview_tee;
  } else if (source.codec == "h264") {
    feed_tee = source.tee;
  } else if (source.codec == "h265") {
    if (!ensure_decode(manager, source) || !ensure_preview_transcode(manager, source)) {
      emit_preview_state(session.session_id, "failed",
                         "could not start H.265 preview transcode");
      return false;
    }
    feed_tee = source.preview_tee;
  } else {
    emit_preview_state(session.session_id, "failed",
                       "camera codec " + source.codec + " cannot be previewed");
    return false;
  }

  const std::string name = "preview-" + session.session_id;
  GstElement* queue = gst_element_factory_make("queue", (name + "-queue").c_str());
  GstElement* parse = gst_element_factory_make("h264parse", (name + "-parse").c_str());
  GstElement* pay = gst_element_factory_make("rtph264pay", (name + "-pay").c_str());
  GstElement* caps = gst_element_factory_make("capsfilter", (name + "-caps").c_str());
  GstElement* webrtc = gst_element_factory_make("webrtcbin", (name + "-webrtc").c_str());
  if (!queue || !parse || !pay || !caps || !webrtc) {
    log_line(session.camera_key, "missing GStreamer elements for preview (queue/h264parse/rtph264pay/webrtcbin)");
    for (GstElement* e : {queue, parse, pay, caps, webrtc}) if (e) gst_object_unref(e);
    emit_preview_state(session.session_id, "failed", "preview elements unavailable on this device");
    return false;
  }

  // Encoded host memory again: leak the oldest so a viewer on a congested link
  // can never backpressure the tee and stall ingest or a Workflow branch. A
  // preview is the most expendable consumer on the camera.
  g_object_set(queue, "leaky", 2, "max-size-buffers", kPreviewQueueBuffers,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);
  // config-interval=-1 re-sends SPS/PPS with every IDR, so a viewer that joins
  // mid-stream can decode from the next keyframe instead of waiting for the
  // camera to volunteer parameter sets.
  g_object_set(pay, "config-interval", -1, "pt", 96, "aggregate-mode", 2, nullptr);
  g_object_set(parse, "config-interval", -1, nullptr);

  // These caps are what webrtcbin turns into the offer's codec line, and they
  // must be set on the request pad *before* negotiation — a pad requested
  // without caps leaves webrtcbin with no codec preference and create-offer
  // returns nothing at all.
  GstCaps* rtp_caps = gst_caps_from_string(
      "application/x-rtp,media=video,encoding-name=H264,payload=96,clock-rate=90000,"
      "packetization-mode=(string)1");
  g_object_set(caps, "caps", rtp_caps, nullptr);

  // max-bundle is what browsers offer; matching it avoids a renegotiation
  // round-trip on connect.
  g_object_set(webrtc, "bundle-policy", 3 /* max-bundle */, "latency", 40, nullptr);

  gst_bin_add_many(GST_BIN(manager.pipeline), queue, parse, pay, caps, webrtc, nullptr);
  if (!gst_element_link_many(queue, parse, pay, caps, nullptr)) {
    log_line(session.camera_key, "failed to link the preview leg");
    gst_caps_unref(rtp_caps);
    for (GstElement* e : {queue, parse, pay, caps, webrtc}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    emit_preview_state(session.session_id, "failed", "preview leg could not be linked");
    return false;
  }

  GstPad* webrtc_sink = gst_element_request_pad(
      webrtc, gst_element_class_get_pad_template(GST_ELEMENT_GET_CLASS(webrtc), "sink_%u"),
      "sink_0", rtp_caps);
  gst_caps_unref(rtp_caps);
  GstPad* caps_src = gst_element_get_static_pad(caps, "src");
  const bool webrtc_linked =
      webrtc_sink && gst_pad_link(caps_src, webrtc_sink) == GST_PAD_LINK_OK;
  gst_object_unref(caps_src);
  if (webrtc_sink) gst_object_unref(webrtc_sink);
  if (!webrtc_linked) {
    log_line(session.camera_key, "failed to link the preview payloader to webrtcbin");
    for (GstElement* e : {queue, parse, pay, caps, webrtc}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    emit_preview_state(session.session_id, "failed", "webrtcbin refused the media pad");
    return false;
  }

  // PLAYING before joining the live tee — the ordering that every other leg
  // here follows, and the one whose absence stopped a camera's streaming task.
  for (GstElement* e : {queue, parse, pay, caps, webrtc}) gst_element_sync_state_with_parent(e);

  GstPad* tee_pad = request_pad(feed_tee, "src_%u");
  GstPad* queue_sink = gst_element_get_static_pad(queue, "sink");
  const bool linked = tee_pad && gst_pad_link(tee_pad, queue_sink) == GST_PAD_LINK_OK;
  gst_object_unref(queue_sink);
  if (!linked) {
    log_line(session.camera_key, "failed to attach the preview leg to the camera's tee");
    if (tee_pad) {
      gst_element_release_request_pad(feed_tee, tee_pad);
      gst_object_unref(tee_pad);
    }
    for (GstElement* e : {queue, parse, pay, caps, webrtc}) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    emit_preview_state(session.session_id, "failed", "preview could not attach to the camera");
    return false;
  }

  session.queue = queue;
  session.parse = parse;
  session.pay = pay;
  session.caps = caps;
  session.webrtc = webrtc;
  session.tee_pad = tee_pad;
  session.tee = feed_tee;
  session.started_us = g_get_monotonic_time();

  // Connect signaling only after the live media leg exists. With an already
  // running shared transcode, webrtcbin can otherwise request negotiation
  // while it has no upstream media and never request it again after tee link,
  // leaving an attached session with no SDP offer.
  auto* negotiation_ctx = preview_ctx_new(session.session_id, webrtc);
  g_signal_connect_data(webrtc, "on-negotiation-needed",
                        G_CALLBACK(preview_on_negotiation_needed), negotiation_ctx,
                        preview_ctx_free, static_cast<GConnectFlags>(0));
  g_signal_connect_data(webrtc, "on-ice-candidate",
                        G_CALLBACK(preview_on_ice_candidate),
                        preview_ctx_new(session.session_id, webrtc),
                        preview_ctx_free, static_cast<GConnectFlags>(0));
  g_signal_connect_data(webrtc, "notify::ice-connection-state",
                        G_CALLBACK(preview_on_ice_state),
                        preview_ctx_new(session.session_id, webrtc),
                        preview_ctx_free, static_cast<GConnectFlags>(0));
  preview_on_negotiation_needed(webrtc, negotiation_ctx);
  log_line(session.camera_key, "preview session " + session.session_id + " attached");
  return true;
}

void teardown_preview(Manager& manager, PreviewSession& session) {
  if (session.is_mvs) {
    // Stop the grab feed first so the worker cannot push into an appsrc that
    // is about to be freed (stop_preview_feed blocks until it has released the
    // camera and dropped its appsrc ref).
    mvs_stop_preview_feed();
    for (GstElement* e : {session.appsrc, session.queue, session.convert, session.scale,
                          session.scaps, session.enc, session.parse, session.pay, session.caps,
                          session.webrtc}) {
      if (!e) continue;
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    session.appsrc = session.queue = session.convert = session.scale = session.scaps =
        session.enc = session.parse = session.pay = session.caps = session.webrtc = nullptr;
    log_line(session.camera_key, "MVS preview session " + session.session_id + " detached");
    return;
  }
  if (session.tee_pad) {
    if (session.queue) {
      GstPad* queue_sink = gst_element_get_static_pad(session.queue, "sink");
      gst_pad_unlink(session.tee_pad, queue_sink);
      gst_object_unref(queue_sink);
    }
    if (session.tee) gst_element_release_request_pad(session.tee, session.tee_pad);
    gst_object_unref(session.tee_pad);
    session.tee_pad = nullptr;
  }
  for (GstElement* e : {session.webrtc, session.caps, session.pay, session.parse, session.queue}) {
    if (!e) continue;
    gst_element_set_state(e, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), e);
  }
  session.queue = session.parse = session.pay = session.caps = session.webrtc = nullptr;
  log_line(session.camera_key, "preview session " + session.session_id + " detached");
}

// detach_branch_leg removes one branch's leg from one camera's NVMM tee.
// A push racing the unlink sees a not-linked pad, which the tee tolerates
// (allow-not-linked). Real DS branches will upgrade this to a blocking-probe
// detach when frame-loss-free replacement matters.
void detach_branch_leg(Manager& manager, BranchLeg& leg) {
  if (leg.tee_pad) {
    if (leg.queue) {
      GstPad* queue_sink = gst_element_get_static_pad(leg.queue, "sink");
      gst_pad_unlink(leg.tee_pad, queue_sink);
      gst_object_unref(queue_sink);
    }
    GstElement* tee = gst_pad_get_parent_element(leg.tee_pad);
    if (tee) {
      gst_element_release_request_pad(tee, leg.tee_pad);
      gst_object_unref(tee);
    }
    gst_object_unref(leg.tee_pad);
    leg.tee_pad = nullptr;
  }
  if (leg.mux_pad) {
    if (leg.queue) {
      GstPad* queue_src = gst_element_get_static_pad(leg.queue, "src");
      gst_pad_unlink(queue_src, leg.mux_pad);
      gst_object_unref(queue_src);
    }
    GstElement* mux = gst_pad_get_parent_element(leg.mux_pad);
    if (mux) {
      gst_element_release_request_pad(mux, leg.mux_pad);
      gst_object_unref(mux);
    }
    gst_object_unref(leg.mux_pad);
    leg.mux_pad = nullptr;
  }
  for (GstElement* element : {leg.queue, leg.sink}) {
    if (!element) continue;
    gst_element_set_state(element, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), element);
  }
  leg.queue = leg.sink = nullptr;
}

GstPadProbeReturn branch_leg_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) {
    __atomic_add_fetch(&static_cast<BranchLeg*>(user_data)->buffers, 1, __ATOMIC_RELAXED);
  }
  return GST_PAD_PROBE_OK;
}

// write_infer_config generates an nvinfer config from the deployment's
// parameters. Mirrors the v1 runtime's generator so a Workflow behaves
// identically under either runtime — the migration must not change detection
// results, only where the frames come from.
std::string write_infer_config(const WorkflowBranch& branch, BranchModel& model, int batch_size) {
  const std::string path = "/tmp/ai-edge-infer-" + branch.runtime_id + "-" +
                           std::to_string(model.gie_id) + ".ini";
  std::ofstream out(path, std::ios::trunc);
  if (!out) return "";
  std::string parser = model.inference.parser_lib;
  if (parser.empty()) {
    const char* env = std::getenv("DEEPSTREAM_YOLO_PARSER_LIBRARY");
    parser = (env && *env) ? env : "/usr/local/lib/libai_yolo_parser.so";
  }
  out << "[property]\n"
      << "gpu-id=0\n"
      << "model-engine-file=" << model.inference.engine_path << "\n"
      << "batch-size=" << batch_size << "\n"
      << "network-mode=2\n"
      << "gie-unique-id=" << model.gie_id << "\n"
      // Ultralytics models are trained/exported for RGB values in [0,1].
      // Without this factor nvinfer feeds [0,255], saturating YOLO26 scores to
      // 1.0 and turning almost every one of its 300 candidates into an object.
      << "net-scale-factor=0.00392156862745098\n"
      << "maintain-aspect-ratio=1\nsymmetric-padding=1\n";
  if (model.task == "pose") {
    // Phase 2 parses the raw pose tensor metadata. process-mode=1 is full
    // frame; this must never crop pose input to the pallet detection.
    out << "network-type=100\nprocess-mode=1\noutput-tensor-meta=1\n";
  } else {
	const std::string labels_path = "/tmp/ai-edge-labels-" + branch.runtime_id + "-" +
	                                std::to_string(model.gie_id) + ".txt";
	if (!model.inference.class_names.empty()) {
	  std::ofstream labels(labels_path, std::ios::trunc);
	  for (const auto& name : model.inference.class_names) labels << name << "\n";
	  if (!labels) return "";
	  out << "labelfile-path=" << labels_path << "\n";
	}
    out << "num-detected-classes=" << model.inference.num_classes << "\n"
        << "network-type=0\ncluster-mode=2\n"
        << "custom-lib-path=" << parser << "\n"
        << "parse-bbox-func-name=NvDsInferParseYolo\n"
        << "[class-attrs-all]\n"
        << "pre-cluster-threshold=" << model.inference.confidence << "\n"
        << "nms-iou-threshold=" << model.inference.iou << "\n"
        << "topk=" << model.inference.max_objects << "\n";
  }
  return out ? path : std::string();
}

GstPadProbeReturn model_infer_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) {
    __atomic_add_fetch(&static_cast<BranchModel*>(user_data)->inferred_buffers, 1, __ATOMIC_RELAXED);
  }
  return GST_PAD_PROBE_OK;
}

struct PoseKeypoint {
  float x{};
  float y{};
  float confidence{};
};

struct PosePerson {
  float left{};
  float top{};
  float width{};
  float height{};
  float confidence{};
  std::vector<PoseKeypoint> keypoints;
};

float pose_value(const float* data, bool features_first, int feature, int candidate,
                 int feature_count, int candidate_count) {
  return features_first ? data[feature * candidate_count + candidate]
                        : data[candidate * feature_count + feature];
}

float pose_iou(const PosePerson& a, const PosePerson& b) {
  const float left = std::max(a.left, b.left);
  const float top = std::max(a.top, b.top);
  const float right = std::min(a.left + a.width, b.left + b.width);
  const float bottom = std::min(a.top + a.height, b.top + b.height);
  const float intersection = std::max(0.0F, right - left) * std::max(0.0F, bottom - top);
  const float total = a.width * a.height + b.width * b.height - intersection;
  return total > 0.0F ? intersection / total : 0.0F;
}

std::vector<PosePerson> parse_pose_tensor(const NvDsInferLayerInfo& layer, int batch_index,
                                          float confidence, float nms_iou, int max_people) {
  std::vector<PosePerson> candidates;
  if (!layer.buffer || layer.inferDims.numDims < 2) return candidates;
  const int a = layer.inferDims.d[layer.inferDims.numDims - 2];
  const int b = layer.inferDims.d[layer.inferDims.numDims - 1];
  const bool raw_features_first = a >= 8 && a <= 512 && (a - 5) % 3 == 0;
  // A raw [features,candidates] tensor can coincidentally have a candidate
  // count that also looks like an end-to-end feature count (for example the
  // 12-candidate self-test). Once the first dimension is a valid raw feature
  // layout, it must win; otherwise the keypoint offset shifts from 5 to 6.
  const bool end_to_end = !raw_features_first && b >= 9 && b <= 512 && (b - 6) % 3 == 0;
  if (!raw_features_first && !end_to_end) return candidates;
  const bool features_first = raw_features_first;
  const int feature_count = features_first ? a : b;
  const int candidate_count = features_first ? b : a;
  const int keypoint_offset = end_to_end ? 6 : 5;
  const int keypoint_count = (feature_count - keypoint_offset) / 3;
  if (keypoint_count <= 0 || candidate_count <= 0) return candidates;
  const size_t sample_values = static_cast<size_t>(feature_count) * candidate_count;
  const auto* data = static_cast<const float*>(layer.buffer) + sample_values * std::max(0, batch_index);
  for (int candidate = 0; candidate < candidate_count; ++candidate) {
    const float score = pose_value(data, features_first, end_to_end ? 4 : 4, candidate,
                                   feature_count, candidate_count);
    if (!std::isfinite(score) || score < confidence) continue;
    PosePerson person;
    person.confidence = score;
    if (end_to_end) {
      const float x1 = pose_value(data, false, 0, candidate, feature_count, candidate_count);
      const float y1 = pose_value(data, false, 1, candidate, feature_count, candidate_count);
      const float x2 = pose_value(data, false, 2, candidate, feature_count, candidate_count);
      const float y2 = pose_value(data, false, 3, candidate, feature_count, candidate_count);
      person.left = x1;
      person.top = y1;
      person.width = x2 - x1;
      person.height = y2 - y1;
    } else {
      const float cx = pose_value(data, true, 0, candidate, feature_count, candidate_count);
      const float cy = pose_value(data, true, 1, candidate, feature_count, candidate_count);
      person.width = pose_value(data, true, 2, candidate, feature_count, candidate_count);
      person.height = pose_value(data, true, 3, candidate, feature_count, candidate_count);
      person.left = cx - person.width * 0.5F;
      person.top = cy - person.height * 0.5F;
    }
    if (person.width <= 0 || person.height <= 0) continue;
    person.keypoints.reserve(keypoint_count);
    for (int k = 0; k < keypoint_count; ++k) {
      const int offset = keypoint_offset + k * 3;
      person.keypoints.push_back(PoseKeypoint{
          pose_value(data, features_first, offset, candidate, feature_count, candidate_count),
          pose_value(data, features_first, offset + 1, candidate, feature_count, candidate_count),
          pose_value(data, features_first, offset + 2, candidate, feature_count, candidate_count)});
    }
    candidates.push_back(std::move(person));
  }
  std::sort(candidates.begin(), candidates.end(), [](const PosePerson& a, const PosePerson& b) {
    return a.confidence > b.confidence;
  });
  std::vector<PosePerson> selected;
  for (auto& candidate : candidates) {
    bool suppressed = false;
    for (const auto& kept : selected) {
      if (pose_iou(candidate, kept) > nms_iou) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) selected.push_back(std::move(candidate));
    if (static_cast<int>(selected.size()) >= std::max(1, max_people)) break;
  }
  return selected;
}

bool model_trigger_matches(const BranchModel& model, const NvDsObjectMeta* object) {
  if (!object) return false;
  if (model.trigger_classes.empty()) return true;
  std::string label = object->obj_label;
  if (label.empty()) label = model.primary_class_name;
  return std::find(model.trigger_classes.begin(), model.trigger_classes.end(), label) !=
         model.trigger_classes.end();
}

// Secondary inference receives the same decoded full frame as primary. It is
// admitted only while a primary detection keeps the activation window alive;
// dropping here avoids invoking TensorRT at all while inactive.
GstPadProbeReturn secondary_gate_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto& model = *static_cast<BranchModel*>(user_data);
  if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) return GST_PAD_PROBE_OK;
  __atomic_add_fetch(&model.candidate_buffers, 1, __ATOMIC_RELAXED);
  GstBuffer* buffer = GST_PAD_PROBE_INFO_BUFFER(info);
  NvDsBatchMeta* batch = gst_buffer_get_nvds_batch_meta(buffer);
  bool triggered = false;
  if (batch) {
    for (NvDsMetaList* frames = batch->frame_meta_list; frames && !triggered; frames = frames->next) {
      auto* frame = static_cast<NvDsFrameMeta*>(frames->data);
      for (NvDsMetaList* objects = frame->obj_meta_list; objects; objects = objects->next) {
        if (model_trigger_matches(model, static_cast<NvDsObjectMeta*>(objects->data))) {
          triggered = true;
          break;
        }
      }
    }
  }
  const gint64 now = g_get_monotonic_time();
  if (triggered) {
    model.active_until_us = now + static_cast<gint64>(std::max(1, model.activation_ms)) * 1000;
  }
  return now <= model.active_until_us ? GST_PAD_PROBE_OK : GST_PAD_PROBE_DROP;
}

// emit_zone_event writes one detection line. The payload is byte-identical in
// shape to the v1 runtime's so ai-service ingestion and every Python tool see
// exactly what they saw before; the envelope gains only `type` (to separate
// events from status on the shared stdout) and `deployment_id` (v1 had one
// process per deployment, so stdout alone identified the Workflow — here one
// process serves them all).
void emit_zone_event(const WorkflowBranch& branch, int source_id, const std::string& camera_key,
                     const Zone& zone, const NvDsObjectMeta* object,
                     double frame_width, double frame_height,
                     const std::string& snapshot_path, const char* transition) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "event");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source_id);
  // Sits OUTSIDE payload: the payload is the v1 detection contract that
  // reaches ai-service and user Python verbatim, and a local filesystem path
  // is neither meaningful nor safe to publish there. It is transport between
  // this process and the Agent only.
  if (!snapshot_path.empty()) {
    json_builder_set_member_name(b, "snapshot_path");
    json_builder_add_string_value(b, snapshot_path.c_str());
  }
  json_builder_set_member_name(b, "payload");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, camera_key.c_str());
  json_builder_set_member_name(b, "track_id");
  json_builder_add_int_value(b, static_cast<gint64>(object->object_id));
  json_builder_set_member_name(b, "class_id");
  json_builder_add_int_value(b, object->class_id);
  json_builder_set_member_name(b, "class_name");
  json_builder_add_string_value(b, object->obj_label[0] ? object->obj_label : branch.class_name.c_str());
  json_builder_set_member_name(b, "confidence");
  json_builder_add_double_value(b, object->confidence);
  json_builder_set_member_name(b, "zone_id");
  json_builder_add_string_value(b, zone.id.c_str());
  json_builder_set_member_name(b, "zone_name");
  json_builder_add_string_value(b, zone.name.c_str());
  json_builder_set_member_name(b, "inside");
  json_builder_add_boolean_value(b, std::string(transition) == "entered");
  json_builder_set_member_name(b, "transition");
  json_builder_add_string_value(b, transition);
  json_builder_set_member_name(b, "bbox");
  json_builder_begin_array(b);
  json_builder_add_double_value(b, object->rect_params.left / frame_width);
  json_builder_add_double_value(b, object->rect_params.top / frame_height);
  json_builder_add_double_value(b, object->rect_params.width / frame_width);
  json_builder_add_double_value(b, object->rect_params.height / frame_height);
  json_builder_end_array(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  emit_json(b);
}

// emit_zone_exit_for_lost_track writes an "exited" line for a track that was
// confirmed inside a zone and then vanished — occlusion, left the frame, or the
// tracker dropped its id — so it never crossed the boundary and never produced
// a normal exit. Without it, downstream occupancy logic that pairs entered and
// exited by track_id never releases that slot, so an NG threshold latches and
// never clears. The object is already gone, so bbox and class are unknown and
// zeroed; track_id + zone + camera are what the occupancy pairing needs. Shape
// is otherwise identical to emit_zone_event's "exited" output.
void emit_zone_exit_for_lost_track(const WorkflowBranch& branch, int source_id,
                                   const std::string& camera_key, const Zone& zone,
                                   guint64 track_id) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "event");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source_id);
  json_builder_set_member_name(b, "payload");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, camera_key.c_str());
  json_builder_set_member_name(b, "track_id");
  json_builder_add_int_value(b, static_cast<gint64>(track_id));
  json_builder_set_member_name(b, "class_id");
  json_builder_add_int_value(b, -1);
  json_builder_set_member_name(b, "class_name");
  json_builder_add_string_value(b, branch.class_name.c_str());
  json_builder_set_member_name(b, "confidence");
  json_builder_add_double_value(b, 0.0);
  json_builder_set_member_name(b, "zone_id");
  json_builder_add_string_value(b, zone.id.c_str());
  json_builder_set_member_name(b, "zone_name");
  json_builder_add_string_value(b, zone.name.c_str());
  json_builder_set_member_name(b, "inside");
  json_builder_add_boolean_value(b, FALSE);
  json_builder_set_member_name(b, "transition");
  json_builder_add_string_value(b, "exited");
  json_builder_set_member_name(b, "bbox");
  json_builder_begin_array(b);
  json_builder_add_double_value(b, 0.0);
  json_builder_add_double_value(b, 0.0);
  json_builder_add_double_value(b, 0.0);
  json_builder_add_double_value(b, 0.0);
  json_builder_end_array(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  emit_json(b);
}

void emit_primary_metadata(WorkflowBranch& branch, const NvDsFrameMeta* frame) {
  if (!frame || branch.models.empty()) return;
  const BranchModel& primary = branch.models.front();
  if (primary.task != "detect") return;
  const int source_id = static_cast<int>(frame->source_id);
  auto camera = branch.camera_keys.find(source_id);
  if (camera == branch.camera_keys.end()) return;

  bool has_objects = false;
  for (NvDsMetaList* items = frame->obj_meta_list; items; items = items->next) {
    auto* object = static_cast<NvDsObjectMeta*>(items->data);
    if (object && static_cast<int>(object->unique_component_id) == primary.gie_id) {
      has_objects = true;
      break;
    }
  }
  if (!has_objects) return;

  const gint64 now = g_get_monotonic_time();
  if (now - branch.last_primary_metadata_emit_us[source_id] < 200000) return;
  branch.last_primary_metadata_emit_us[source_id] = now;

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "event");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source_id);
  json_builder_set_member_name(b, "payload");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, camera->second.c_str());
  json_builder_set_member_name(b, "frame_num");
  json_builder_add_int_value(b, frame->frame_num);
  json_builder_set_member_name(b, "frame_pts_ns");
  json_builder_add_int_value(b, static_cast<gint64>(frame->buf_pts));
  json_builder_set_member_name(b, "models");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, primary.tool_key.c_str());
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "task");
  json_builder_add_string_value(b, "detect");
  json_builder_set_member_name(b, "objects");
  json_builder_begin_array(b);
  for (NvDsMetaList* items = frame->obj_meta_list; items; items = items->next) {
    auto* object = static_cast<NvDsObjectMeta*>(items->data);
    if (!object || static_cast<int>(object->unique_component_id) != primary.gie_id) continue;
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "track_id");
    json_builder_add_int_value(b, static_cast<gint64>(object->object_id));
    json_builder_set_member_name(b, "class_id");
    json_builder_add_int_value(b, object->class_id);
    json_builder_set_member_name(b, "class_name");
    json_builder_add_string_value(b, object->obj_label[0] ? object->obj_label : branch.class_name.c_str());
    json_builder_set_member_name(b, "confidence");
    json_builder_add_double_value(b, object->confidence);
    json_builder_set_member_name(b, "bbox");
    json_builder_begin_array(b);
    json_builder_add_double_value(b, object->rect_params.left / std::max(1, branch.mux_width));
    json_builder_add_double_value(b, object->rect_params.top / std::max(1, branch.mux_height));
    json_builder_add_double_value(b, object->rect_params.width / std::max(1, branch.mux_width));
    json_builder_add_double_value(b, object->rect_params.height / std::max(1, branch.mux_height));
    json_builder_end_array(b);
    json_builder_end_object(b);
  }
  json_builder_end_array(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  emit_json(b);
}

std::vector<PosePerson> pose_people_for_frame(const BranchModel& model,
                                              const NvDsFrameMeta* frame) {
  for (NvDsMetaList* metas = frame->frame_user_meta_list; metas; metas = metas->next) {
    auto* user = static_cast<NvDsUserMeta*>(metas->data);
    if (!user || user->base_meta.meta_type != NVDSINFER_TENSOR_OUTPUT_META) continue;
    auto* tensor = static_cast<NvDsInferTensorMeta*>(user->user_meta_data);
    if (!tensor || static_cast<int>(tensor->unique_id) != model.gie_id ||
        tensor->num_output_layers == 0 || !tensor->out_buf_ptrs_host) continue;
    for (guint i = 0; i < tensor->num_output_layers; ++i) {
      NvDsInferLayerInfo layer = tensor->output_layers_info[i];
      layer.buffer = tensor->out_buf_ptrs_host[i];
      auto people = parse_pose_tensor(layer, static_cast<int>(frame->batch_id),
                                      static_cast<float>(model.inference.confidence),
                                      static_cast<float>(model.inference.iou),
                                      std::min(10, model.inference.max_objects));
      if (!people.empty()) return people;
    }
  }
  return {};
}

void emit_pose_metadata(BranchModel& model, NvDsFrameMeta* frame,
                        const std::vector<PosePerson>& people) {
  WorkflowBranch& branch = *model.owner;
  const int source_id = static_cast<int>(frame->source_id);
  auto camera = branch.camera_keys.find(source_id);
  if (camera == branch.camera_keys.end()) return;
  const float input_width = 640.0F;
  const float input_height = 640.0F;

  std::string snapshot_path;
  auto snapshot_source = branch.snapshot_sources.find(source_id);
  if (snapshot_source != branch.snapshot_sources.end() && snapshot_source->second) {
    snapshot_path = write_snapshot_for_pts(*snapshot_source->second, frame->buf_pts);
  }

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "event");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source_id);
  if (!snapshot_path.empty()) {
    json_builder_set_member_name(b, "snapshot_path");
    json_builder_add_string_value(b, snapshot_path.c_str());
  }
  json_builder_set_member_name(b, "payload");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, camera->second.c_str());
  json_builder_set_member_name(b, "frame_num");
  json_builder_add_int_value(b, frame->frame_num);
  json_builder_set_member_name(b, "frame_pts_ns");
  json_builder_add_int_value(b, static_cast<gint64>(frame->buf_pts));
  json_builder_set_member_name(b, "models");
  json_builder_begin_object(b);

  const BranchModel& primary = branch.models.front();
  json_builder_set_member_name(b, primary.tool_key.c_str());
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "task");
  json_builder_add_string_value(b, "detect");
  json_builder_set_member_name(b, "objects");
  json_builder_begin_array(b);
  for (NvDsMetaList* objects = frame->obj_meta_list; objects; objects = objects->next) {
    auto* object = static_cast<NvDsObjectMeta*>(objects->data);
    if (static_cast<int>(object->unique_component_id) != primary.gie_id) continue;
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "track_id");
    json_builder_add_int_value(b, static_cast<gint64>(object->object_id));
    json_builder_set_member_name(b, "class_id");
    json_builder_add_int_value(b, object->class_id);
    json_builder_set_member_name(b, "class_name");
    json_builder_add_string_value(b, object->obj_label[0] ? object->obj_label : branch.class_name.c_str());
    json_builder_set_member_name(b, "confidence");
    json_builder_add_double_value(b, object->confidence);
    json_builder_set_member_name(b, "bbox");
    json_builder_begin_array(b);
    json_builder_add_double_value(b, object->rect_params.left / std::max(1, branch.mux_width));
    json_builder_add_double_value(b, object->rect_params.top / std::max(1, branch.mux_height));
    json_builder_add_double_value(b, object->rect_params.width / std::max(1, branch.mux_width));
    json_builder_add_double_value(b, object->rect_params.height / std::max(1, branch.mux_height));
    json_builder_end_array(b);
    json_builder_end_object(b);
  }
  json_builder_end_array(b);
  json_builder_end_object(b);

  json_builder_set_member_name(b, model.tool_key.c_str());
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "task");
  json_builder_add_string_value(b, "pose");
  json_builder_set_member_name(b, "people");
  json_builder_begin_array(b);
  for (const auto& person : people) {
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "confidence");
    json_builder_add_double_value(b, person.confidence);
    json_builder_set_member_name(b, "bbox");
    json_builder_begin_array(b);
    json_builder_add_double_value(b, std::clamp(person.left / input_width, 0.0F, 1.0F));
    json_builder_add_double_value(b, std::clamp(person.top / input_height, 0.0F, 1.0F));
    json_builder_add_double_value(b, std::clamp(person.width / input_width, 0.0F, 1.0F));
    json_builder_add_double_value(b, std::clamp(person.height / input_height, 0.0F, 1.0F));
    json_builder_end_array(b);
    json_builder_set_member_name(b, "keypoints");
    json_builder_begin_array(b);
    for (size_t i = 0; i < person.keypoints.size(); ++i) {
      const auto& point = person.keypoints[i];
      json_builder_begin_object(b);
      json_builder_set_member_name(b, "index");
      json_builder_add_int_value(b, static_cast<gint64>(i));
      json_builder_set_member_name(b, "x");
      json_builder_add_double_value(b, std::clamp(point.x / input_width, 0.0F, 1.0F));
      json_builder_set_member_name(b, "y");
      json_builder_add_double_value(b, std::clamp(point.y / input_height, 0.0F, 1.0F));
      json_builder_set_member_name(b, "confidence");
      json_builder_add_double_value(b, point.confidence);
      json_builder_end_object(b);
    }
    json_builder_end_array(b);
    json_builder_end_object(b);
  }
  json_builder_end_array(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  emit_json(b);
}

GstPadProbeReturn secondary_output_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto& model = *static_cast<BranchModel*>(user_data);
  if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) || !model.owner) {
    return GST_PAD_PROBE_OK;
  }
  __atomic_add_fetch(&model.inferred_buffers, 1, __ATOMIC_RELAXED);
  GstBuffer* buffer = GST_PAD_PROBE_INFO_BUFFER(info);
  NvDsBatchMeta* batch = gst_buffer_get_nvds_batch_meta(buffer);
  if (!batch) return GST_PAD_PROBE_OK;
  const gint64 now = g_get_monotonic_time();
  for (NvDsMetaList* frames = batch->frame_meta_list; frames; frames = frames->next) {
    auto* frame = static_cast<NvDsFrameMeta*>(frames->data);
    const int source_id = static_cast<int>(frame->source_id);
    if (now - model.last_emit_by_source[source_id] < 200000) continue;
    auto people = pose_people_for_frame(model, frame);
    if (people.empty()) continue;
    model.last_emit_by_source[source_id] = now;
    emit_pose_metadata(model, frame, people);
  }
  return GST_PAD_PROBE_OK;
}

void emit_preview_overlays(const WorkflowBranch& branch, const NvDsFrameMeta* frame) {
  if (!g_manager || !frame) return;
  const int source_id = static_cast<int>(frame->source_id);

  auto camera = branch.camera_keys.find(source_id);
  if (camera == branch.camera_keys.end()) return;
  const gint64 now = g_get_monotonic_time();
  std::vector<std::string> sessions;
  {
    std::lock_guard<std::mutex> lock(g_manager->preview_mutex);
    for (auto& [session_id, subscription] : g_manager->overlay_subscriptions) {
      if (subscription.deployment_id != branch.deployment_id ||
          subscription.camera_key != camera->second ||
          now - subscription.last_emit_us < 33333) continue;  // bounded at 30 updates/s
      subscription.last_emit_us = now;
      sessions.push_back(session_id);
    }
  }
  if (sessions.empty()) return;

  for (const auto& session_id : sessions) {
    JsonBuilder* b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, "preview_overlay");
    json_builder_set_member_name(b, "session_id");
    json_builder_add_string_value(b, session_id.c_str());
    json_builder_set_member_name(b, "metadata");
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "deployment_id");
    json_builder_add_string_value(b, branch.deployment_id.c_str());
    json_builder_set_member_name(b, "camera_key");
    json_builder_add_string_value(b, camera->second.c_str());
    json_builder_set_member_name(b, "frame_num");
    json_builder_add_int_value(b, frame->frame_num);
    json_builder_set_member_name(b, "objects");
    json_builder_begin_array(b);
    int object_count = 0;
    const int primary_gie = branch.models.empty() ? -1 : branch.models.front().gie_id;
    for (NvDsMetaList* items = frame->obj_meta_list; items && object_count < 100; items = items->next) {
      auto* object = static_cast<NvDsObjectMeta*>(items->data);
      if (!object || (primary_gie >= 0 && static_cast<int>(object->unique_component_id) != primary_gie)) continue;
      json_builder_begin_object(b);
      json_builder_set_member_name(b, "track_id");
      json_builder_add_int_value(b, static_cast<gint64>(object->object_id));
      json_builder_set_member_name(b, "class_id");
      json_builder_add_int_value(b, object->class_id);
      json_builder_set_member_name(b, "class_name");
      json_builder_add_string_value(b, object->obj_label[0] ? object->obj_label : branch.class_name.c_str());
      json_builder_set_member_name(b, "confidence");
      json_builder_add_double_value(b, object->confidence);
      json_builder_set_member_name(b, "bbox");
      json_builder_begin_array(b);
      json_builder_add_double_value(b, object->rect_params.left / std::max(1, branch.mux_width));
      json_builder_add_double_value(b, object->rect_params.top / std::max(1, branch.mux_height));
      json_builder_add_double_value(b, object->rect_params.width / std::max(1, branch.mux_width));
      json_builder_add_double_value(b, object->rect_params.height / std::max(1, branch.mux_height));
      json_builder_end_array(b);
      json_builder_end_object(b);
      object_count++;
    }
    json_builder_end_array(b);
    json_builder_set_member_name(b, "zones");
    json_builder_begin_array(b);
    auto zones = branch.zones.find(source_id);
    if (zones != branch.zones.end()) {
      for (const auto& zone : zones->second) {
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "id");
        json_builder_add_string_value(b, zone.id.c_str());
        json_builder_set_member_name(b, "name");
        json_builder_add_string_value(b, zone.name.c_str());
        json_builder_set_member_name(b, "polygon");
        json_builder_begin_array(b);
        for (const auto& point : zone.polygon) {
          json_builder_begin_object(b);
          json_builder_set_member_name(b, "x");
          json_builder_add_double_value(b, point.x);
          json_builder_set_member_name(b, "y");
          json_builder_add_double_value(b, point.y);
          json_builder_end_object(b);
        }
        json_builder_end_array(b);
        json_builder_end_object(b);
      }
    }
    json_builder_end_array(b);
    json_builder_end_object(b);
    json_builder_end_object(b);
    emit_json(b);
  }
}

// branch_zone_probe evaluates this Workflow's zones against the batch's
// detections. It runs on the tracker's src pad, so object_id is a stable track
// rather than a per-frame detection index.
//
// The state machine is v1's, unchanged: a track must be confirmed OUTSIDE
// before an entry is legal (appearing inside a polygon is occupancy, not an
// entry), entries need min_track_frames consecutive inside frames, exits need
// at least kMinimumExitFrames, and a neutral hysteresis band around the
// boundary neither arms nor fires so bbox jitter cannot produce an event storm.
GstPadProbeReturn branch_zone_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto& branch = *static_cast<WorkflowBranch*>(user_data);
  if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) return GST_PAD_PROBE_OK;
  GstBuffer* buffer = GST_PAD_PROBE_INFO_BUFFER(info);
  NvDsBatchMeta* batch = gst_buffer_get_nvds_batch_meta(buffer);
  if (!batch) return GST_PAD_PROBE_OK;

  for (NvDsMetaList* frames = batch->frame_meta_list; frames; frames = frames->next) {
    auto* frame = static_cast<NvDsFrameMeta*>(frames->data);
    emit_preview_overlays(branch, frame);
    emit_primary_metadata(branch, frame);
  }
  if (branch.zones.empty()) return GST_PAD_PROBE_OK;

  for (NvDsMetaList* frames = batch->frame_meta_list; frames; frames = frames->next) {
    auto* frame = static_cast<NvDsFrameMeta*>(frames->data);
    const int source_id = static_cast<int>(frame->source_id);
    auto zones = branch.zones.find(source_id);
    if (zones == branch.zones.end()) continue;
    // Object coordinates are in the MUX OUTPUT resolution, not the source's.
    // Normalising by frame->source_frame_width/height — which is what the v1
    // runtime does — squashes every anchor into the top-left
    // mux/source fraction of the unit square whenever the two differ, so a
    // zone drawn over the lower or right part of the frame can never be
    // entered. Measured directly: with a 1920x1080 source, a mux of 960x544
    // produced zero entries and a mux of 1920x1080 produced 46 from the same
    // clip and the same zone.
    const double frame_width = branch.mux_width > 0 ? branch.mux_width : 1;
    const double frame_height = branch.mux_height > 0 ? branch.mux_height : 1;
    // find, not operator[]: subscripting would INSERT on an unknown source_id
    // from the streaming thread, mutating a map the main loop also reads.
    auto camera_it = branch.camera_keys.find(source_id);
    if (camera_it == branch.camera_keys.end()) continue;
    const std::string& camera_key = camera_it->second;

    for (NvDsMetaList* objects = frame->obj_meta_list; objects; objects = objects->next) {
      auto* object = static_cast<NvDsObjectMeta*>(objects->data);
      // Every class declared by the model contract reaches metadata logic.
      // The previous class_id == 0 filter was a traffic-demo assumption and
      // silently discarded all non-zero classes in custom models.
      if (object->object_id == UNTRACKED_OBJECT_ID) continue;
      // Bottom-centre of the box: where the object meets the ground, which is
      // what a floor-plane zone is drawn against.
      const Point anchor{
          (object->rect_params.left + object->rect_params.width * 0.5) / frame_width,
          (object->rect_params.top + object->rect_params.height) / frame_height};

      for (const Zone& zone : zones->second) {
        TrackKey key{source_id, object->object_id, zone.id};
        TrackState& state = branch.tracks[key];
        const bool geometrically_inside = point_in_polygon(anchor, zone.polygon);
        const double boundary_distance = distance_to_polygon(anchor, zone.polygon);
        const bool now_inside = geometrically_inside && boundary_distance >= kZoneHysteresis;
        const bool now_outside = !geometrically_inside && boundary_distance >= kZoneHysteresis;
        const int min_frames = branch.min_track_frames;
        if (now_inside) {
          state.consecutive_inside++;
          state.consecutive_outside = 0;
          if (!state.inside && (state.armed || zone.trigger_mode == "occupancy") &&
              state.consecutive_inside >= min_frames) {
            state.inside = true;
            state.armed = false;
            // Capture the frame that actually produced this detection, matched
            // by the PTS carried through from the decoder, before anything
            // downstream can move on from it.
            std::string snapshot_path;
            auto snapshot_source = branch.snapshot_sources.find(source_id);
            if (snapshot_source != branch.snapshot_sources.end() && snapshot_source->second) {
              snapshot_path = write_snapshot_for_pts(*snapshot_source->second, frame->buf_pts);
            }
            emit_zone_event(branch, source_id, camera_key, zone, object,
                            frame_width, frame_height, snapshot_path, "entered");
            __atomic_add_fetch(&branch.events_emitted, 1, __ATOMIC_RELAXED);
          }
        } else if (now_outside) {
          state.consecutive_outside++;
          state.consecutive_inside = 0;
          if (state.inside) {
            const int exit_frames = std::max(min_frames, kMinimumExitFrames);
            if (state.consecutive_outside >= exit_frames) {
              emit_zone_event(branch, source_id, camera_key, zone, object,
                              frame_width, frame_height, "", "exited");
              __atomic_add_fetch(&branch.events_emitted, 1, __ATOMIC_RELAXED);
              state.inside = false;
              state.armed = true;
            }
          } else if (state.consecutive_outside >= min_frames) {
            state.armed = true;
          }
        } else {
          state.consecutive_inside = 0;
          state.consecutive_outside = 0;
        }
        state.last_frame = frame->frame_num;
      }
    }

    for (auto it = branch.tracks.begin(); it != branch.tracks.end();) {
      const bool same_source = std::get<0>(it->first) == source_id;
      const guint64 current_frame = static_cast<guint64>(std::max(frame->frame_num, 0));
      const bool stale =
          current_frame > it->second.last_frame + static_cast<guint64>(branch.stale_track_frames);
      if (same_source && stale) {
        // A track that goes stale while still confirmed inside a zone left
        // without ever crossing the boundary. Close its occupancy explicitly
        // so downstream entered/exited pairing does not latch forever.
        if (it->second.inside) {
          const std::string& lost_zone_id = std::get<2>(it->first);
          for (const Zone& zone : zones->second) {
            if (zone.id == lost_zone_id) {
              emit_zone_exit_for_lost_track(branch, source_id, camera_key, zone,
                                            std::get<1>(it->first));
              __atomic_add_fetch(&branch.events_emitted, 1, __ATOMIC_RELAXED);
              break;
            }
          }
        }
        it = branch.tracks.erase(it);
      } else {
        ++it;
      }
    }
    // Diagnostic counters. A track must be confirmed outside ("armed") before
    // an entry is legal, so armed==0 with tracks>0 means every object was
    // first seen already inside the zone — occupancy, which never fires. That
    // is the difference between "the zone is wrong" and "nothing entered", and
    // it is not otherwise visible from outside the process.
    gint64 armed = 0, inside = 0;
    for (const auto& [key, state] : branch.tracks) {
      if (state.armed) armed++;
      if (state.inside) inside++;
    }
    __atomic_store_n(&branch.tracked_count, static_cast<gint64>(branch.tracks.size()), __ATOMIC_RELAXED);
    __atomic_store_n(&branch.armed_count, armed, __ATOMIC_RELAXED);
    __atomic_store_n(&branch.inside_count, inside, __ATOMIC_RELAXED);
  }
  return GST_PAD_PROBE_OK;
}

// build_inference_chain creates this deployment's mux/infer/tracker/sink.
// batch_size is the number of cameras the branch watches; nvstreammux batches
// across them so one inference pass covers every camera in the Workflow.
bool build_inference_chain(Manager& manager, WorkflowBranch& branch, int batch_size) {
  if (batch_size < 1) batch_size = 1;
  const std::string name = "branch-" + branch.runtime_id;
  branch.mux = gst_element_factory_make("nvstreammux", (name + "-mux").c_str());
  branch.sink = gst_element_factory_make("fakesink", (name + "-sink").c_str());
  branch.model_tee = gst_element_factory_make("tee", (name + "-model-tee").c_str());
  branch.output_queue = gst_element_factory_make("queue", (name + "-output-queue").c_str());
  if (branch.models.empty() && branch.has_inference) {
    BranchModel primary;
    primary.tool_key = "primary";
    primary.inference = branch.inference;
    branch.models.push_back(std::move(primary));
  }
  for (size_t i = 0; i < branch.models.size(); ++i) {
    BranchModel& model = branch.models[i];
    model.owner = &branch;
    model.gie_id = static_cast<int>(++manager.gie_seq);
    model.infer = gst_element_factory_make("nvinfer", (name + "-infer-" + std::to_string(i)).c_str());
    if (i > 0) {
      model.queue = gst_element_factory_make("queue", (name + "-model-queue-" + std::to_string(i)).c_str());
      model.sink = gst_element_factory_make("fakesink", (name + "-model-sink-" + std::to_string(i)).c_str());
      model.primary_class_name = branch.class_name;
    }
  }
  branch.infer = branch.models.empty() ? nullptr : branch.models.front().infer;
  if (branch.tracker.enabled) {
    branch.tracker_el = gst_element_factory_make("nvtracker", (name + "-tracker").c_str());
  }
  bool missing_model_element = false;
  for (size_t i = 0; i < branch.models.size(); ++i) {
    missing_model_element = missing_model_element || !branch.models[i].infer ||
        (i > 0 && (!branch.models[i].queue || !branch.models[i].sink));
  }
  if (!branch.mux || !branch.infer || !branch.sink || !branch.model_tee ||
      !branch.output_queue || missing_model_element || (branch.tracker.enabled && !branch.tracker_el)) {
    log_line("", "missing DeepStream elements for branch " + branch.deployment_id);
    for (auto& model : branch.models) {
      for (GstElement* e : {model.infer, model.queue, model.sink}) if (e) gst_object_unref(e);
    }
    for (GstElement* e : {branch.mux, branch.tracker_el, branch.model_tee, branch.output_queue, branch.sink}) if (e) gst_object_unref(e);
    branch.mux = branch.infer = branch.tracker_el = branch.sink = nullptr;
    return false;
  }

  // live-source keeps the mux from waiting on wall-clock timestamps that a
  // camera will never satisfy, and batched-push-timeout bounds how long it
  // holds a partial batch — without it one stalled camera would stall
  // inference for every other camera in the same Workflow.
  g_object_set(branch.mux,
               "batch-size", static_cast<guint>(batch_size),
               "width", branch.mux_width,
               "height", branch.mux_height,
               "live-source", TRUE,
               "batched-push-timeout", branch.batched_push_timeout_us,
               nullptr);

  for (auto& model : branch.models) {
    std::string config = model.inference.config_path;
    if (config.empty()) {
    // Engines are built ahead of time by the Agent and referenced here. If the
    // engine is missing, nvinfer would silently fall back to building one from
    // the model files — and it does that synchronously on this thread, which
    // means minutes with the main loop blocked and EVERY camera and Workflow
    // on this Edge frozen. Fail the one branch instead; the supervisor owns
    // engine preparation and will re-issue add_branch once it is ready.
    std::ifstream engine(model.inference.engine_path, std::ios::binary);
    if (!engine) {
      log_line("", "branch " + branch.deployment_id +
                       " has no prebuilt TensorRT engine — refusing to build one inline");
      return false;
    }
    engine.seekg(0, std::ios::end);
    const std::streamoff engine_size = engine.tellg();
    model.engine_bytes = engine_size > 0 ? static_cast<gint64>(engine_size) : 0;
    engine.seekg(0, std::ios::beg);
    config = write_infer_config(branch, model, batch_size);
    if (config.empty()) {
      log_line("", "could not write nvinfer config for branch " + branch.deployment_id);
      return false;
    }
      model.generated_config = config;
    }
    g_object_set(model.infer, "config-file-path", config.c_str(),
                 "batch-size", static_cast<guint>(batch_size), nullptr);
  }

  if (branch.tracker_el) {
    std::string lib = branch.tracker.ll_lib;
    std::string cfg = branch.tracker.ll_config;
    if (lib.empty()) {
      const char* env = std::getenv("DEEPSTREAM_TRACKER_LIBRARY");
      lib = (env && *env) ? env
                          : "/opt/nvidia/deepstream/deepstream/lib/libnvds_nvmultiobjecttracker.so";
    }
    if (cfg.empty()) {
      const char* env = std::getenv("DEEPSTREAM_TRACKER_CONFIG");
      cfg = (env && *env)
                ? env
                : "/opt/nvidia/deepstream/deepstream/samples/configs/deepstream-app/config_tracker_NvDCF_perf.yml";
    }
    g_object_set(branch.tracker_el, "ll-lib-file", lib.c_str(), "ll-config-file", cfg.c_str(),
                 "tracker-width", branch.tracker.width, "tracker-height", branch.tracker.height,
                 nullptr);
  }
  g_object_set(branch.sink, "sync", FALSE, "async", FALSE, nullptr);
  g_object_set(branch.output_queue, "max-size-buffers", 2, "max-size-bytes", 0,
               "max-size-time", static_cast<guint64>(0), "leaky", 2, nullptr);
  for (size_t i = 1; i < branch.models.size(); ++i) {
    auto& model = branch.models[i];
    g_object_set(model.queue, "max-size-buffers", 1, "max-size-bytes", 0,
                 "max-size-time", static_cast<guint64>(0), "leaky", 2, nullptr);
    g_object_set(model.sink, "sync", FALSE, "async", FALSE, nullptr);
  }

  gst_bin_add_many(GST_BIN(manager.pipeline), branch.mux, branch.model_tee,
                   branch.output_queue, branch.sink, nullptr);
  gst_bin_add(GST_BIN(manager.pipeline), branch.models.front().infer);
  for (size_t i = 1; i < branch.models.size(); ++i) {
    auto& model = branch.models[i];
    gst_bin_add_many(GST_BIN(manager.pipeline), model.queue, model.infer, model.sink, nullptr);
  }
  if (branch.tracker_el) gst_bin_add(GST_BIN(manager.pipeline), branch.tracker_el);
  gboolean linked = gst_element_link(branch.mux, branch.models.front().infer);
  GstElement* tail = branch.models.front().infer;
  if (linked && branch.tracker_el) {
    linked = gst_element_link(tail, branch.tracker_el);
    tail = branch.tracker_el;
  }
  if (linked) linked = gst_element_link(tail, branch.model_tee);
  if (linked) linked = gst_element_link_many(branch.model_tee, branch.output_queue, branch.sink, nullptr);
  for (size_t i = 1; linked && i < branch.models.size(); ++i) {
    auto& model = branch.models[i];
    linked = gst_element_link_many(branch.model_tee, model.queue, model.infer, model.sink, nullptr);
    if (linked) {
      GstPad* gate = gst_element_get_static_pad(model.queue, "sink");
      gst_pad_add_probe(gate, GST_PAD_PROBE_TYPE_BUFFER, secondary_gate_probe, &model, nullptr);
      gst_object_unref(gate);
    }
  }
  if (!linked) {
    log_line("", "failed to link inference chain for branch " + branch.deployment_id);
    return false;
  }

  for (auto& model : branch.models) {
    GstPad* infer_src = gst_element_get_static_pad(model.infer, "src");
    gst_pad_add_probe(infer_src, GST_PAD_PROBE_TYPE_BUFFER,
                      model.task == "pose" ? secondary_output_probe : model_infer_probe,
                      &model, nullptr);
    gst_object_unref(infer_src);
  }

  // Zones are evaluated after the tracker so object_id is a stable track id
  // rather than a per-frame detection index — an entry must be attributable to
  // one object over time, not re-fired every frame.
  GstElement* zone_stage = branch.tracker_el ? branch.tracker_el : branch.infer;
  GstPad* zone_src = gst_element_get_static_pad(zone_stage, "src");
  gst_pad_add_probe(zone_src, GST_PAD_PROBE_TYPE_BUFFER, branch_zone_probe, &branch, nullptr);
  gst_object_unref(zone_src);

  for (GstElement* e : {branch.mux, branch.tracker_el, branch.model_tee,
                        branch.output_queue, branch.sink}) {
    if (e) gst_element_sync_state_with_parent(e);
  }
  for (size_t i = 0; i < branch.models.size(); ++i) {
    auto& model = branch.models[i];
    for (GstElement* e : {model.queue, model.infer, model.sink}) {
      if (e) gst_element_sync_state_with_parent(e);
    }
  }
  log_line("", "inference chain ready for branch " + branch.deployment_id +
                   " (batch=" + std::to_string(batch_size) + ")");
  return true;
}

void teardown_inference_chain(Manager& manager, WorkflowBranch& branch) {
  for (auto& model : branch.models) {
    for (GstElement* e : {model.queue, model.infer, model.sink}) {
      if (!e) continue;
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    model.queue = model.infer = model.sink = nullptr;
    if (!model.generated_config.empty()) {
      std::remove(model.generated_config.c_str());
      model.generated_config.clear();
    }
  }
  for (GstElement* e : {branch.mux, branch.tracker_el, branch.model_tee,
                        branch.output_queue, branch.sink}) {
    if (!e) continue;
    gst_element_set_state(e, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), e);
  }
  branch.mux = branch.infer = branch.tracker_el = branch.model_tee =
      branch.output_queue = branch.sink = nullptr;
}

// attach_branch_leg links one branch onto a camera's decoded NVMM tee,
// building the shared decode chain first if this is the camera's first branch.
// The leaky queue is the branch isolation boundary: a slow or wedged branch
// drops ITS OWN frames and never backpressures decode, ingest, or a sibling
// branch.
//
// When the camera has not negotiated a codec yet the leg is recorded as
// pending and attached later — deployments are reconciled on their own
// schedule and must not fail just because a camera is still connecting.
bool attach_branch_leg(Manager& manager, WorkflowBranch& branch, CameraSource& source) {
  if (!ensure_decode(manager, source)) {
    if (source.codec.empty()) {
      branch.legs[source.spec.camera_key] = BranchLeg{};  // pending
      log_line(source.spec.camera_key,
               "branch " + branch.deployment_id + " queued until the codec is negotiated");
      return true;
    }
    return false;
  }

  BranchLeg leg;
  leg.source_id = source.spec.source_id;
  const std::string name = "branch-" + branch.runtime_id + "-" + source.spec.camera_key;
  leg.queue = gst_element_factory_make("queue", (name + "-queue").c_str());
  if (!leg.queue) return false;
  g_object_set(leg.queue, "leaky", 2, "max-size-buffers", kNvmmLegQueueBuffers,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);
  gst_bin_add(GST_BIN(manager.pipeline), leg.queue);

  if (branch.mux) {
    // Feed this camera into the Workflow's own batcher. The pad index is the
    // camera's stable source_id, which is what downstream metadata uses to
    // attribute a detection back to a camera.
    const std::string pad_name = "sink_" + std::to_string(leg.source_id);
    leg.mux_pad = request_pad(branch.mux, pad_name.c_str());
    if (!leg.mux_pad) leg.mux_pad = request_pad(branch.mux, "sink_%u");
    GstPad* queue_src = gst_element_get_static_pad(leg.queue, "src");
    const bool muxed = leg.mux_pad && gst_pad_link(queue_src, leg.mux_pad) == GST_PAD_LINK_OK;
    gst_object_unref(queue_src);
    if (!muxed) {
      log_line(source.spec.camera_key, "failed to link leg into the mux for " + branch.deployment_id);
      detach_branch_leg(manager, leg);
      return false;
    }
  } else {
    // No model on this deployment: terminate the leg locally so the tee still
    // has a consumer and the leg's isolation behaviour is unchanged.
    leg.sink = gst_element_factory_make("fakesink", (name + "-sink").c_str());
    if (!leg.sink) { detach_branch_leg(manager, leg); return false; }
    g_object_set(leg.sink, "sync", FALSE, "async", FALSE, nullptr);
    gst_bin_add(GST_BIN(manager.pipeline), leg.sink);
    if (!gst_element_link(leg.queue, leg.sink)) {
      log_line(source.spec.camera_key, "failed to link branch leg for " + branch.deployment_id);
      detach_branch_leg(manager, leg);
      return false;
    }
  }
  // PLAYING before joining the live NVMM tee, for the same reason the decode
  // chain does: a tee pushing into a NULL-state element gets FLUSHING back and
  // propagates it upstream, which stops the camera.
  gst_element_sync_state_with_parent(leg.queue);
  if (leg.sink) gst_element_sync_state_with_parent(leg.sink);

  leg.tee_pad = request_pad(source.nvmm_tee, "src_%u");
  GstPad* queue_sink = gst_element_get_static_pad(leg.queue, "sink");
  const bool linked = leg.tee_pad && gst_pad_link(leg.tee_pad, queue_sink) == GST_PAD_LINK_OK;
  gst_object_unref(queue_sink);
  if (!linked) {
    log_line(source.spec.camera_key, "failed to attach branch leg to NVMM tee for " + branch.deployment_id);
    detach_branch_leg(manager, leg);
    return false;
  }
  GstPad* queue_src = gst_element_get_static_pad(leg.queue, "src");
  branch.legs[source.spec.camera_key] = leg;
  gst_pad_add_probe(queue_src, GST_PAD_PROBE_TYPE_BUFFER, branch_leg_probe,
                    &branch.legs[source.spec.camera_key], nullptr);
  gst_object_unref(queue_src);

  // Only a branch with zones on this camera can raise an event that needs a
  // snapshot, so the JPEG ring is built for exactly those cameras rather than
  // encoding every decoded frame of every camera unconditionally.
  if (branch.zones.count(source.spec.source_id) > 0 && ensure_snapshot_leg(manager, source)) {
    branch.snapshot_sources[source.spec.source_id] = &source;
  }
  return true;
}

// camera_needs_snapshots reports whether any branch still has zones on this
// camera — the condition for keeping the JPEG ring encoding.
bool camera_needs_snapshots(Manager& manager, int source_id) {
  for (const auto& [deployment_id, branch] : manager.branches) {
    if (branch.snapshot_sources.count(source_id) > 0) return true;
  }
  return false;
}

void release_snapshot_if_idle(Manager& manager, CameraSource& source) {
  if (!source.snapshot_sink) return;
  if (camera_needs_snapshots(manager, source.spec.source_id)) return;
  teardown_snapshot_leg(manager, source);
}

// camera_has_attached_legs reports whether any branch still consumes this
// camera's decoded output — the condition for keeping decode alive.
bool camera_has_attached_legs(Manager& manager, const std::string& camera_key) {
  for (const auto& [deployment_id, branch] : manager.branches) {
    auto leg = branch.legs.find(camera_key);
    if (leg != branch.legs.end() && leg->second.attached()) return true;
  }
  return false;
}

bool camera_has_previews(const Manager& manager, const std::string& camera_key) {
  for (const auto& [session_id, session] : manager.previews)
    if (session->camera_key == camera_key) return true;
  return false;
}

// release_decode_if_idle frees the hardware decoder as soon as the last branch
// leaves, so a camera kept open only for preview or evidence costs no decoder
// session. Pending legs do not count: they hold no surfaces.
//
// An H.265 preview is the exception: it transcodes off the NVMM tee, so it is a
// decode consumer in its own right. Without this check, the last Workflow
// leaving a camera would rip decode out from under everyone watching it.
void release_decode_if_idle(Manager& manager, CameraSource& source) {
  if (!source.nvmm_tee) return;
  // MVS raw ingest has no decoder to release; its NVMM tee is the persistent
  // upstream source and must live until remove_camera.
  if (source.spec.source_kind == "mvs") return;
  if (camera_has_attached_legs(manager, source.spec.camera_key)) return;
  if (source.preview_tee && camera_has_previews(manager, source.spec.camera_key)) return;
  teardown_preview_transcode(manager, source);
  teardown_decode(manager, source);
}

// attach_pending_legs is called once a camera's codec is known; it converts
// every leg that was waiting on this camera into a real attachment.
void attach_pending_legs(Manager& manager, CameraSource& source) {
  bool wanted = false;
  for (const auto& [deployment_id, branch] : manager.branches) {
    auto leg = branch.legs.find(source.spec.camera_key);
    if (leg != branch.legs.end() && !leg->second.attached()) { wanted = true; break; }
  }
  if (!wanted) return;
  if (!ensure_decode(manager, source)) return;

  for (auto& [deployment_id, branch] : manager.branches) {
    auto leg = branch.legs.find(source.spec.camera_key);
    if (leg == branch.legs.end() || leg->second.attached()) continue;
    branch.legs.erase(leg);
    if (!attach_branch_leg(manager, branch, source)) {
      log_line(source.spec.camera_key, "deferred branch attach failed for " + deployment_id);
    } else {
      log_line(source.spec.camera_key, "deferred branch attached for " + deployment_id);
    }
  }
}

// --- reconnect scheduling ----------------------------------------------------

struct RetryContext {
  Manager* manager;
  std::string camera_key;
};

gboolean retry_connect(gpointer user_data);

void schedule_reconnect(Manager& manager, CameraSource& source, const std::string& reason) {
  if (manager.shutting_down || source.retry_timeout_id != 0) return;

  // Streaming long enough counts as a healthy session: start backoff over.
  if (source.streaming_since_us > 0 &&
      (g_get_monotonic_time() - source.streaming_since_us) / G_USEC_PER_SEC >= kBackoffResetAfterStreamingSec) {
    source.backoff_attempts = 0;
  }

  teardown_source_bin(manager, source);
  source.state = SourceState::Reconnecting;
  source.reconnects++;
  source.last_error = redact_uris(reason);
  emit_state(source, reason);

  int delay = 1 << (source.backoff_attempts < 6 ? source.backoff_attempts : 6);
  if (delay > kBackoffCapSec) delay = kBackoffCapSec;
  source.backoff_attempts++;
  log_line(source.spec.camera_key, "reconnect in " + std::to_string(delay) + "s: " + reason);

  auto* retry = new RetryContext{&manager, source.spec.camera_key};
  source.retry_timeout_id = g_timeout_add_seconds_full(
      G_PRIORITY_DEFAULT, delay, retry_connect, retry,
      [](gpointer data) { delete static_cast<RetryContext*>(data); });
}

gboolean retry_connect(gpointer user_data) {
  auto* retry = static_cast<RetryContext*>(user_data);
  Manager& manager = *retry->manager;
  auto it = manager.sources.find(retry->camera_key);
  if (it == manager.sources.end() || manager.shutting_down) return G_SOURCE_REMOVE;
  CameraSource& source = *it->second;
  source.retry_timeout_id = 0;
  source.state = SourceState::Connecting;
  emit_state(source, "");
  if (!build_source_bin(manager, source)) {
    schedule_reconnect(manager, source, "source bin rebuild failed");
  }
  return G_SOURCE_REMOVE;
}

// --- periodic health tick ----------------------------------------------------

gboolean stall_tick(gpointer user_data) {
  auto& manager = *static_cast<Manager*>(user_data);
  const gint64 now_us = g_get_monotonic_time();
  for (auto& [key, source_ptr] : manager.sources) {
    CameraSource& source = *source_ptr;
    if (source.state != SourceState::Streaming) continue;
    const gint64 last = __atomic_load_n(&source.last_buffer_us, __ATOMIC_RELAXED);
    if (last > 0 && (now_us - last) / G_USEC_PER_SEC >= kStallTimeoutSec) {
      source.state = SourceState::Stalled;
      emit_state(source, "no frames for " + std::to_string(kStallTimeoutSec) + "s");
      schedule_reconnect(manager, source, "stalled stream");
    }
  }
  return G_SOURCE_CONTINUE;
}

// emit_branch_stats reports per-Workflow inference throughput. It is the
// signal that separates "the camera is fine but this Workflow is not keeping
// up" from an ingest problem — infer_fps below the camera's decode_fps means
// this branch's leaky queue is dropping, and only this branch is affected.
void emit_branch_stats(WorkflowBranch& branch, double elapsed) {
  if (!branch.has_inference) return;
  std::vector<gint64> model_totals;
  std::vector<double> model_fps;
  std::vector<double> model_duty;
  model_totals.reserve(branch.models.size());
  model_fps.reserve(branch.models.size());
  model_duty.reserve(branch.models.size());
  for (auto& model : branch.models) {
    const gint64 total = __atomic_load_n(&model.inferred_buffers, __ATOMIC_RELAXED);
    model_totals.push_back(total);
    model_fps.push_back(elapsed > 0 ? (total - model.prev_inferred_buffers) / elapsed : 0.0);
    const gint64 candidates = model.stage == "primary"
        ? total
        : __atomic_load_n(&model.candidate_buffers, __ATOMIC_RELAXED);
    const gint64 candidate_delta = candidates - model.prev_candidate_buffers;
    const gint64 inferred_delta = total - model.prev_inferred_buffers;
    model_duty.push_back(model.stage == "primary" ? 100.0
        : (candidate_delta > 0 ? std::min(100.0, inferred_delta * 100.0 / candidate_delta) : 0.0));
    model.prev_inferred_buffers = total;
    model.prev_candidate_buffers = candidates;
  }
  const gint64 inferred = model_totals.empty() ? 0 : model_totals.front();
  const double infer_fps = model_fps.empty() ? 0.0 : model_fps.front();
  if (g_getenv("EDGE_MEDIA_DIAGNOSTICS") && elapsed > 0) {
    log_line("", "media-rates deployment=" + branch.deployment_id +
                 " infer_fps=" + std::to_string(infer_fps));
  }

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "branch_stats");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "state");
  json_builder_add_string_value(b, branch.failed ? "failed" : "running");
  json_builder_set_member_name(b, "cameras");
  json_builder_begin_array(b);
  for (const auto& [camera_key, leg] : branch.legs) {
    json_builder_add_string_value(b, camera_key.c_str());
  }
  json_builder_end_array(b);
  json_builder_set_member_name(b, "infer_fps");
  json_builder_add_double_value(b, std::round(infer_fps * 10) / 10);
  json_builder_set_member_name(b, "inferred_total");
  json_builder_add_int_value(b, inferred);
  json_builder_set_member_name(b, "models");
  json_builder_begin_array(b);
  const gint64 now = g_get_monotonic_time();
  for (size_t i = 0; i < branch.models.size(); ++i) {
    const auto& model = branch.models[i];
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "tool_key");
    json_builder_add_string_value(b, model.tool_key.c_str());
    json_builder_set_member_name(b, "task");
    json_builder_add_string_value(b, model.task.c_str());
    json_builder_set_member_name(b, "stage");
    json_builder_add_string_value(b, model.stage.c_str());
    json_builder_set_member_name(b, "gie_id");
    json_builder_add_int_value(b, model.gie_id);
    json_builder_set_member_name(b, "fps");
    json_builder_add_double_value(b, std::round(model_fps[i] * 10) / 10);
    json_builder_set_member_name(b, "inferred_total");
    json_builder_add_int_value(b, model_totals[i]);
    json_builder_set_member_name(b, "duty_cycle_percent");
    json_builder_add_double_value(b, std::round(model_duty[i] * 10) / 10);
    json_builder_set_member_name(b, "engine_bytes");
    json_builder_add_int_value(b, model.engine_bytes);
    json_builder_set_member_name(b, "active");
    json_builder_add_boolean_value(b, model.stage == "primary" || now <= model.active_until_us);
    json_builder_set_member_name(b, "state");
    json_builder_add_string_value(b, model.failed ? "failed" : "running");
    if (!model.last_error.empty()) {
      json_builder_set_member_name(b, "last_error");
      json_builder_add_string_value(b, model.last_error.c_str());
    }
    json_builder_end_object(b);
  }
  json_builder_end_array(b);
  // Zone diagnostics: how many regions this Workflow is evaluating, how many
  // tracks it is currently debouncing, and how many entries it has fired.
  // zones>0 with tracks==0 for a streaming camera means detections are not
  // reaching the zone stage at all — a different fault from "no one entered".
  json_builder_set_member_name(b, "zones");
  gint64 zone_count = 0;
  for (const auto& [source_id, zones] : branch.zones) zone_count += static_cast<gint64>(zones.size());
  json_builder_add_int_value(b, zone_count);
  json_builder_set_member_name(b, "tracked");
  json_builder_add_int_value(b, __atomic_load_n(&branch.tracked_count, __ATOMIC_RELAXED));
  json_builder_set_member_name(b, "armed");
  json_builder_add_int_value(b, __atomic_load_n(&branch.armed_count, __ATOMIC_RELAXED));
  json_builder_set_member_name(b, "inside");
  json_builder_add_int_value(b, __atomic_load_n(&branch.inside_count, __ATOMIC_RELAXED));
  json_builder_set_member_name(b, "events_total");
  json_builder_add_int_value(b, __atomic_load_n(&branch.events_emitted, __ATOMIC_RELAXED));
  json_builder_end_object(b);
  emit_json(b);
}

gboolean stats_tick(gpointer user_data) {
  auto& manager = *static_cast<Manager*>(user_data);
  for (auto& [key, source_ptr] : manager.sources) emit_stats(*source_ptr);
  static gint64 prev_us = 0;
  const gint64 now_us = g_get_monotonic_time();
  const double elapsed = prev_us > 0 ? (now_us - prev_us) / 1e6 : 0;
  prev_us = now_us;
  for (auto& [deployment_id, branch] : manager.branches) emit_branch_stats(branch, elapsed);
  return G_SOURCE_CONTINUE;
}

// --- bus ---------------------------------------------------------------------

CameraSource* source_for_message(Manager& manager, GstMessage* message) {
  for (GstObject* obj = GST_MESSAGE_SRC(message); obj; obj = GST_OBJECT_PARENT(obj)) {
    for (auto& [key, source_ptr] : manager.sources) {
      if (source_ptr->bin && GST_OBJECT(source_ptr->bin) == obj) return source_ptr.get();
    }
  }
  return nullptr;
}

// branch_for_message attributes an error to the deployment that owns the
// failing element. A bad engine file, an OOM inside nvinfer, or a tracker
// config error must take down only that Workflow — the invariant is that one
// Workflow's crash never stops another's, nor ingest.
WorkflowBranch* branch_for_message(Manager& manager, GstMessage* message) {
  for (GstObject* obj = GST_MESSAGE_SRC(message); obj; obj = GST_OBJECT_PARENT(obj)) {
    for (auto& [deployment_id, branch] : manager.branches) {
      for (GstElement* e : {branch.mux, branch.infer, branch.tracker_el, branch.model_tee,
                            branch.output_queue, branch.sink}) {
        if (e && GST_OBJECT(e) == obj) return &branch;
      }
      for (auto& [camera_key, leg] : branch.legs) {
        for (GstElement* e : {leg.queue, leg.sink}) {
          if (e && GST_OBJECT(e) == obj) return &branch;
        }
      }
    }
  }
  return nullptr;
}

BranchModel* secondary_for_message(Manager& manager, GstMessage* message,
                                   WorkflowBranch** owner) {
  for (GstObject* obj = GST_MESSAGE_SRC(message); obj; obj = GST_OBJECT_PARENT(obj)) {
    for (auto& [deployment_id, branch] : manager.branches) {
      for (size_t i = 1; i < branch.models.size(); ++i) {
        auto& model = branch.models[i];
        for (GstElement* e : {model.queue, model.infer, model.sink}) {
          if (e && GST_OBJECT(e) == obj) {
            *owner = &branch;
            return &model;
          }
        }
      }
    }
  }
  return nullptr;
}

void fail_secondary(Manager& manager, WorkflowBranch& branch, BranchModel& model,
                    const std::string& reason) {
  if (model.failed) return;
  log_line("", "secondary model " + model.tool_key + " in branch " +
                   branch.deployment_id + " failed: " + reason);
  if (branch.model_tee && model.queue) gst_element_unlink(branch.model_tee, model.queue);
  for (GstElement* e : {model.queue, model.infer, model.sink}) {
    if (!e) continue;
    gst_element_set_state(e, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), e);
  }
  model.queue = model.infer = model.sink = nullptr;
  model.failed = true;
  model.last_error = reason;
}

// evidence_owner_for_message attributes an error (e.g. disk full, a muxer
// fault) to the camera whose evidence leg produced it, so a recording failure
// can never be mistaken for an ingest or Workflow failure.
CameraSource* evidence_owner_for_message(Manager& manager, GstMessage* message) {
  for (GstObject* obj = GST_MESSAGE_SRC(message); obj; obj = GST_OBJECT_PARENT(obj)) {
    for (auto& [key, source_ptr] : manager.sources) {
      for (GstElement* e : {source_ptr->evidence_queue, source_ptr->evidence_sink}) {
        if (e && GST_OBJECT(e) == obj) return source_ptr.get();
      }
    }
  }
  return nullptr;
}

// fail_evidence tears down a broken evidence leg and stops there: ingest,
// decode, and every Workflow branch on the camera are unaffected. Not
// retried automatically — matching how fail_branch already behaves, the Go
// supervisor's reconcile diff only resends add_camera when its OWN view of
// desired state changes, so it will not notice this failure and re-issue one
// on its own. Recovery today means restarting the Agent (which always
// replays the full camera set) or a future reconcile enhancement that reacts
// to a reported failure — the same gap Phase 6 exists to close for branches.
void fail_evidence(Manager& manager, CameraSource& source, const std::string& reason) {
  log_line(source.spec.camera_key, "evidence recording failed: " + reason);
  // Do not drive a failed splitmuxsink to NULL synchronously from the bus
  // callback. Some muxer timestamp failures make that state change wait for
  // finalisation forever, blocking the GLib main loop (stats, reconnects and
  // every camera on this Edge). Cut the upstream leg immediately and leave
  // the inert sink owned by the pipeline until process shutdown instead.
  if (source.evidence_tee_pad) {
    GstPad* queue_sink = gst_element_get_static_pad(source.evidence_queue, "sink");
    gst_pad_unlink(source.evidence_tee_pad, queue_sink);
    gst_object_unref(queue_sink);
    if (source.tee) gst_element_release_request_pad(source.tee, source.evidence_tee_pad);
    gst_object_unref(source.evidence_tee_pad);
    source.evidence_tee_pad = nullptr;
  }
  if (source.evidence_queue) {
    gst_element_set_state(source.evidence_queue, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), source.evidence_queue);
    source.evidence_queue = nullptr;
  }
  // Empty prevents a reconcile from attempting another recorder during this
  // process lifetime. Exact-frame JPEG snapshots remain available.
  source.evidence_dir.clear();
  log_line(source.spec.camera_key, "evidence recording disabled; inference remains active");
}

// fail_branch tears a broken Workflow down to nothing, releasing the decoders
// it was the last user of, and reports it. It is NOT retried here: the Go
// supervisor owns desired state and will re-issue add_branch on the next
// reconcile, which is also where a corrected model would arrive.
void fail_branch(Manager& manager, WorkflowBranch& branch, const std::string& reason) {
  if (branch.failed) return;
  branch.failed = true;
  const std::string deployment_id = branch.deployment_id;
  log_line("", "branch " + deployment_id + " failed: " + reason);
  std::vector<std::string> touched;
  for (auto& [camera_key, leg] : branch.legs) {
    detach_branch_leg(manager, leg);
    touched.push_back(camera_key);
  }
  branch.legs.clear();
  // Clear before the release checks below, so this branch's own entries do not
  // make the camera look like it still needs a snapshot ring.
  branch.snapshot_sources.clear();
  teardown_inference_chain(manager, branch);
  emit_branch_state(branch, "failed");
  for (const std::string& camera_key : touched) {
    auto source = manager.sources.find(camera_key);
    if (source == manager.sources.end()) continue;
    release_snapshot_if_idle(manager, *source->second);
    release_decode_if_idle(manager, *source->second);
  }
}

gboolean bus_message(GstBus*, GstMessage* message, gpointer user_data) {
  auto& manager = *static_cast<Manager*>(user_data);
  switch (GST_MESSAGE_TYPE(message)) {
    case GST_MESSAGE_ERROR: {
      GError* error = nullptr;
      gchar* debug = nullptr;
      gst_message_parse_error(message, &error, &debug);
      const std::string text = error ? error->message : "unknown pipeline error";
      const std::string detail = debug ? debug : "";
      const std::string origin = GST_MESSAGE_SRC(message) ? GST_OBJECT_NAME(GST_MESSAGE_SRC(message)) : "unknown";
      g_clear_error(&error);
      g_free(debug);
      if (is_fatal_gpu_pipeline_error(text, detail, origin)) {
        // CUDA error 700 leaves the whole CUDA context unusable. Branch/source
        // isolation is unsafe from this point onward, even if GStreamer keeps
        // the process alive. Exit through normal cleanup; IngestManager.Run
        // observes the non-zero exit and restarts us with topology replay.
        log_line("", "fatal CUDA context error from " + origin + "; requesting supervised restart");
        manager.fatal_gpu_error = true;
        manager.shutting_down = true;
        g_main_loop_quit(manager.loop);
        break;
      }
      if (CameraSource* source = source_for_message(manager, message)) {
        // One camera's failure must never take down the process — contain it
        // to that source bin and let backoff bring it back.
        schedule_reconnect(manager, *source, text);
      } else {
        WorkflowBranch* owner = nullptr;
        if (BranchModel* secondary = secondary_for_message(manager, message, &owner)) {
          fail_secondary(manager, *owner, *secondary, text);
        } else if (WorkflowBranch* branch = branch_for_message(manager, message)) {
        // One Workflow's failure must never take down another's, or ingest.
          fail_branch(manager, *branch, text);
        } else if (CameraSource* evidence_source = evidence_owner_for_message(manager, message)) {
        // Evidence is best-effort buffering — a disk error there must never
        // touch ingest, decode, or any Workflow branch on the camera.
          fail_evidence(manager, *evidence_source, text);
        } else {
        // Unattributable almost always means "from something we already tore
        // down": schedule_reconnect nulls source.bin before the dying
        // rtspsrc's own error reaches the bus, so the late message matches no
        // camera and no branch. Treating that as fatal killed the entire
        // process — every other camera included — for one camera's ordinary
        // reconnect. Recovery is already owned by the reconnect and stall
        // paths, so log it and keep running.
          log_line("", "unattributed pipeline error from " + origin + ": " + text +
                           (detail.empty() ? "" : " | " + detail));
        }
      }
      break;
    }
    case GST_MESSAGE_EOS:
      // Camera EOS is dropped at each tee's sink pad (see
      // tee_sink_event_probe), so reaching here means something other than a
      // camera ended the stream — a genuinely unrecoverable pipeline state.
      // The Go supervisor relaunches us.
      log_line("", "pipeline EOS");
      manager.shutting_down = true;
      g_main_loop_quit(manager.loop);
      break;
    case GST_MESSAGE_ELEMENT: {
      // rtspsrc posts element messages on connection trouble before erroring;
      // no action needed, stall/error paths cover recovery.
      break;
    }
    default:
      break;
  }
  return TRUE;
}

// --- control (stdin) ---------------------------------------------------------

void handle_add_camera(Manager& manager, JsonObject* obj) {
  CameraSpec spec;
  if (json_object_has_member(obj, "camera_key")) spec.camera_key = json_object_get_string_member(obj, "camera_key");
  if (json_object_has_member(obj, "uri")) spec.uri = json_object_get_string_member(obj, "uri");
  if (json_object_has_member(obj, "source_kind")) spec.source_kind = json_object_get_string_member(obj, "source_kind");
  if (spec.source_kind == "gige_mvs") spec.source_kind = "mvs";
  if (json_object_has_member(obj, "serial_number")) spec.serial_number = json_object_get_string_member(obj, "serial_number");
  if (json_object_has_member(obj, "device_ip")) spec.device_ip = json_object_get_string_member(obj, "device_ip");
  if (json_object_has_member(obj, "pixel_format")) spec.pixel_format = json_object_get_string_member(obj, "pixel_format");
  auto json_number = [&](const char* key) -> double {
    if (!json_object_has_member(obj, key)) return 0.0;
    JsonNode* node = json_object_get_member(obj, key);
    return (node && JSON_NODE_HOLDS_VALUE(node)) ? json_node_get_double(node) : 0.0;
  };
  spec.exposure_us = json_number("exposure_us");
  spec.gain_db = json_number("gain_db");
  spec.frame_rate = json_number("frame_rate");
  if (json_object_has_member(obj, "latency_ms")) spec.latency_ms = static_cast<int>(json_object_get_int_member(obj, "latency_ms"));
  if (json_object_has_member(obj, "source_id")) spec.source_id = static_cast<int>(json_object_get_int_member(obj, "source_id"));
  const bool is_mvs = spec.source_kind == "mvs";
  if (spec.camera_key.empty() || (!is_mvs && spec.uri.empty()) ||
      (is_mvs && (spec.serial_number.empty() || spec.device_ip.empty()))) {
    log_line("", "add_camera rejected: camera identity is incomplete");
    return;
  }
  if (spec.latency_ms <= 0) spec.latency_ms = 200;

  // Evidence is optional and orthogonal to the camera binding itself — an
  // empty evidence_dir means the Agent has not asked this camera to buffer.
  std::string evidence_dir;
  guint evidence_max_files = 0;
  if (json_object_has_member(obj, "evidence_dir")) evidence_dir = json_object_get_string_member(obj, "evidence_dir");
  if (json_object_has_member(obj, "evidence_max_files")) {
    evidence_max_files = static_cast<guint>(std::max<gint64>(0, json_object_get_int_member(obj, "evidence_max_files")));
  }

  auto existing = manager.sources.find(spec.camera_key);
  if (existing != manager.sources.end()) {
    CameraSource& source = *existing->second;
    if (is_mvs || source.spec.source_kind == "mvs") {
      if (source.spec.source_kind == spec.source_kind &&
          source.spec.serial_number == spec.serial_number && source.spec.device_ip == spec.device_ip) {
        source.spec.source_id = spec.source_id;
        return;
      }
      log_line(spec.camera_key, "MVS identity change requires remove_camera before add_camera");
      return;
    }
    // Evidence is independent of the camera binding: pick up a newly-supplied
    // directory (e.g. after fail_evidence tore the leg down, or the Agent
    // enabling recording for a camera that started without it) even when the
    // URI/latency below are unchanged, and even before the early return.
    if (source.evidence_dir.empty() && !evidence_dir.empty()) {
      source.evidence_dir = evidence_dir;
      source.evidence_max_files = evidence_max_files;
    }
    ensure_evidence_leg(manager, source);  // idempotent; no-op once already built
    if (source.spec.uri == spec.uri && source.spec.latency_ms == spec.latency_ms) {
      source.spec.source_id = spec.source_id;  // ID remaps are metadata-only
      return;                                  // no change: never reconnect a healthy camera
    }
    // Binding changed: replace only the upstream source bin. The persistent
    // tee — and every Workflow branch and evidence leg attached to it — must
    // survive a URI or latency rebind.
    if (source.retry_timeout_id != 0) {
      g_source_remove(source.retry_timeout_id);
      source.retry_timeout_id = 0;
    }
    teardown_source_bin(manager, source);
    source.spec = std::move(spec);
    source.state = SourceState::Connecting;
    source.backoff_attempts = 0;
    emit_state(source, "rebinding");
    if (!build_source_bin(manager, source)) {
      schedule_reconnect(manager, source, "rebind source bin build failed");
    }
    return;
  }

  auto source = std::make_unique<CameraSource>();
  source->spec = std::move(spec);
  source->evidence_dir = evidence_dir;
  source->evidence_max_files = evidence_max_files;
  source->state = SourceState::Connecting;
  CameraSource& ref = *source;
  manager.sources[ref.spec.camera_key] = std::move(source);
  if (is_mvs) {
    // A config-only standalone preview may already own the exclusive MVS
    // handle. Close it before promoting this camera into persistent ingest;
    // future previews attach to the shared source and no longer open a handle.
    for (auto preview = manager.previews.begin(); preview != manager.previews.end();) {
      if (!preview->second->is_mvs) {
        ++preview;
        continue;
      }
      const std::string session_id = preview->first;
      teardown_preview(manager, *preview->second);
      preview = manager.previews.erase(preview);
      emit_preview_state(session_id, "closed", "camera promoted to shared ingest");
    }
  }
  emit_state(ref, "");
  log_line(ref.spec.camera_key, "adding camera source");
  if (is_mvs) {
    if (!build_mvs_ingest_source(manager, ref, obj)) {
      ref.state = SourceState::Stalled;
      ref.last_error = "MVS source build failed";
      emit_state(ref, ref.last_error);
    }
    return;
  }
  if (!build_source_bin(manager, ref)) {
    schedule_reconnect(manager, ref, "initial source bin build failed");
  }
  ensure_evidence_leg(manager, ref);  // needs only the tee, which build_source_bin creates first
}

void emit_branch_state(const WorkflowBranch& branch, const std::string& state) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "branch_state");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "state");
  json_builder_add_string_value(b, state.c_str());
  json_builder_set_member_name(b, "branch_token");
  json_builder_add_string_value(b, branch.branch_token.c_str());
  json_builder_set_member_name(b, "cameras");
  json_builder_begin_array(b);
  for (const auto& [camera_key, leg] : branch.legs) {
    json_builder_add_string_value(b, camera_key.c_str());
  }
  json_builder_end_array(b);
  json_builder_end_object(b);
  emit_json(b);
}

void remove_branch_by_id(Manager& manager, const std::string& deployment_id,
                         bool emit_removed = true) {
  auto it = manager.branches.find(deployment_id);
  if (it == manager.branches.end()) return;
  std::vector<std::string> touched;
  for (auto& [camera_key, leg] : it->second.legs) {
    detach_branch_leg(manager, leg);
    touched.push_back(camera_key);
  }
  teardown_inference_chain(manager, it->second);
  if (emit_removed) emit_branch_state(it->second, "removed");
  manager.branches.erase(it);
  // Erase first, then check: the release helpers must not see this branch's
  // own legs when deciding whether decode or the snapshot ring is still needed.
  for (const std::string& camera_key : touched) {
    auto source = manager.sources.find(camera_key);
    if (source == manager.sources.end()) continue;
    release_snapshot_if_idle(manager, *source->second);
    release_decode_if_idle(manager, *source->second);
  }
  log_line("", "removed branch deployment=" + deployment_id);
}

void handle_add_branch(Manager& manager, JsonObject* obj) {
  if (!json_object_has_member(obj, "deployment_id") || !json_object_has_member(obj, "cameras")) {
    log_line("", "add_branch rejected: deployment_id and cameras are required");
    return;
  }
  const std::string deployment_id = json_object_get_string_member(obj, "deployment_id");
  const bool replacing = manager.branches.count(deployment_id) > 0;
  // Build under a temporary map key. The old branch remains live until this
  // candidate has its complete inference chain and camera legs. std::map node
  // extraction below preserves the WorkflowBranch address, which is required
  // because GStreamer probes retain pointers into this object.
  const std::string candidate_key = deployment_id + "-candidate-" +
                                    std::to_string(++manager.bin_seq);
  WorkflowBranch& branch = manager.branches[candidate_key];
  branch.deployment_id = deployment_id;
  if (json_object_has_member(obj, "branch_token")) {
    branch.branch_token = json_object_get_string_member(obj, "branch_token");
  }
  branch.runtime_id = candidate_key;

  auto parse_inference = [](JsonObject* inf, BranchInference& cfg) {
    if (json_object_has_member(inf, "config_path")) cfg.config_path = json_object_get_string_member(inf, "config_path");
    if (json_object_has_member(inf, "engine_path")) cfg.engine_path = json_object_get_string_member(inf, "engine_path");
    if (json_object_has_member(inf, "parser_lib")) cfg.parser_lib = json_object_get_string_member(inf, "parser_lib");
    if (json_object_has_member(inf, "confidence")) cfg.confidence = json_object_get_double_member(inf, "confidence");
    if (json_object_has_member(inf, "iou")) cfg.iou = json_object_get_double_member(inf, "iou");
    if (json_object_has_member(inf, "max_objects")) cfg.max_objects = static_cast<int>(json_object_get_int_member(inf, "max_objects"));
    if (json_object_has_member(inf, "num_classes")) cfg.num_classes = static_cast<int>(json_object_get_int_member(inf, "num_classes"));
    if (json_object_has_member(inf, "class_names")) {
      JsonArray* names = json_object_get_array_member(inf, "class_names");
      cfg.class_names.clear();
      for (guint i = 0; i < json_array_get_length(names); ++i) {
        const char* name = json_array_get_string_element(names, i);
        if (name && *name) cfg.class_names.emplace_back(name);
      }
      if (!cfg.class_names.empty()) cfg.num_classes = static_cast<int>(cfg.class_names.size());
    }
  };

  if (json_object_has_member(obj, "models")) {
    JsonArray* models = json_object_get_array_member(obj, "models");
    for (guint i = 0; i < json_array_get_length(models); ++i) {
      JsonObject* item = json_array_get_object_element(models, i);
      if (!item || !json_object_has_member(item, "inference")) continue;
      BranchModel model;
      if (json_object_has_member(item, "tool_key")) model.tool_key = json_object_get_string_member(item, "tool_key");
      if (json_object_has_member(item, "task")) model.task = json_object_get_string_member(item, "task");
      if (json_object_has_member(item, "stage")) model.stage = json_object_get_string_member(item, "stage");
      if (json_object_has_member(item, "operate_on")) model.operate_on = json_object_get_string_member(item, "operate_on");
      if (json_object_has_member(item, "trigger_model")) model.trigger_model = json_object_get_string_member(item, "trigger_model");
      if (json_object_has_member(item, "activation_ms")) model.activation_ms = static_cast<int>(json_object_get_int_member(item, "activation_ms"));
      if (json_object_has_member(item, "trigger_classes")) {
        JsonArray* classes = json_object_get_array_member(item, "trigger_classes");
        for (guint c = 0; c < json_array_get_length(classes); ++c) {
          model.trigger_classes.emplace_back(json_array_get_string_element(classes, c));
        }
      }
      parse_inference(json_object_get_object_member(item, "inference"), model.inference);
      if (!model.inference.config_path.empty() || !model.inference.engine_path.empty()) {
        branch.models.push_back(std::move(model));
      }
    }
    branch.has_inference = !branch.models.empty();
    int primary_count = 0;
    for (const auto& model : branch.models) if (model.stage == "primary") primary_count++;
    if (branch.models.size() > 4 || (!branch.models.empty() &&
        (primary_count != 1 || branch.models.front().stage != "primary"))) {
      log_line("", "add_branch rejected: models must contain 1-4 ordered models with exactly one primary first");
      manager.branches.erase(candidate_key);
      return;
    }
  }

  // Inference is optional: a deployment with no model still gets its legs and
  // its isolation, it just terminates them locally. That keeps logic-only and
  // ingest-only deployments working, and keeps the socket-count tests free of
  // any model dependency.
  if (json_object_has_member(obj, "inference")) {
    JsonObject* inf = json_object_get_object_member(obj, "inference");
    BranchInference& cfg = branch.inference;
    parse_inference(inf, cfg);
    if (branch.models.empty()) branch.has_inference = !cfg.config_path.empty() || !cfg.engine_path.empty();
  }
  if (json_object_has_member(obj, "tracker")) {
    JsonObject* trk = json_object_get_object_member(obj, "tracker");
    BranchTracker& cfg = branch.tracker;
    if (json_object_has_member(trk, "enabled")) cfg.enabled = json_object_get_boolean_member(trk, "enabled");
    if (json_object_has_member(trk, "ll_lib")) cfg.ll_lib = json_object_get_string_member(trk, "ll_lib");
    if (json_object_has_member(trk, "ll_config")) cfg.ll_config = json_object_get_string_member(trk, "ll_config");
    if (json_object_has_member(trk, "width")) cfg.width = static_cast<int>(json_object_get_int_member(trk, "width"));
    if (json_object_has_member(trk, "height")) cfg.height = static_cast<int>(json_object_get_int_member(trk, "height"));
  }
  // Zones and their debounce settings. Sent per camera because a Workflow may
  // draw different regions on each of its cameras.
  if (json_object_has_member(obj, "zone_config")) {
    JsonObject* zc = json_object_get_object_member(obj, "zone_config");
    if (json_object_has_member(zc, "min_track_frames")) {
      branch.min_track_frames =
          std::max(1, static_cast<int>(json_object_get_int_member(zc, "min_track_frames")));
    }
    if (json_object_has_member(zc, "stale_track_frames")) {
      branch.stale_track_frames = static_cast<int>(json_object_get_int_member(zc, "stale_track_frames"));
    }
    if (json_object_has_member(zc, "class_name")) {
      branch.class_name = json_object_get_string_member(zc, "class_name");
    }
  }
  if (json_object_has_member(obj, "sources")) {
    JsonArray* sources = json_object_get_array_member(obj, "sources");
    for (guint i = 0; i < json_array_get_length(sources); ++i) {
      JsonObject* src = json_array_get_object_element(sources, i);
      if (!json_object_has_member(src, "source_id") || !json_object_has_member(src, "camera_key")) continue;
      const int source_id = static_cast<int>(json_object_get_int_member(src, "source_id"));
      branch.camera_keys[source_id] = json_object_get_string_member(src, "camera_key");
      if (!json_object_has_member(src, "zones")) continue;
      JsonArray* zones = json_object_get_array_member(src, "zones");
      std::vector<Zone> parsed;
      for (guint z = 0; z < json_array_get_length(zones); ++z) {
        JsonObject* zone_json = json_array_get_object_element(zones, z);
        Zone zone;
        if (json_object_has_member(zone_json, "id")) zone.id = json_object_get_string_member(zone_json, "id");
        if (json_object_has_member(zone_json, "name")) zone.name = json_object_get_string_member(zone_json, "name");
        if (json_object_has_member(zone_json, "trigger_mode")) zone.trigger_mode = json_object_get_string_member(zone_json, "trigger_mode");
        if (json_object_has_member(zone_json, "polygon")) {
          JsonArray* polygon = json_object_get_array_member(zone_json, "polygon");
          for (guint p = 0; p < json_array_get_length(polygon); ++p) {
            JsonArray* pair = json_array_get_array_element(polygon, p);
            if (!pair || json_array_get_length(pair) < 2) continue;
            zone.polygon.push_back(Point{json_array_get_double_element(pair, 0),
                                         json_array_get_double_element(pair, 1)});
          }
        }
        // A polygon needs three points to enclose anything; anything less
        // would make every point "outside" and silently emit nothing.
        if (zone.polygon.size() >= 3 && !zone.id.empty()) {
          parsed.push_back(std::move(zone));
        } else {
          log_line("", "branch " + deployment_id + " ignoring degenerate zone '" + zone.id + "'");
        }
      }
      if (!parsed.empty()) branch.zones[source_id] = std::move(parsed);
    }
  }
  if (json_object_has_member(obj, "mux")) {
    JsonObject* mux = json_object_get_object_member(obj, "mux");
    if (json_object_has_member(mux, "width")) branch.mux_width = static_cast<int>(json_object_get_int_member(mux, "width"));
    if (json_object_has_member(mux, "height")) branch.mux_height = static_cast<int>(json_object_get_int_member(mux, "height"));
    if (json_object_has_member(mux, "batched_push_timeout_us")) {
      branch.batched_push_timeout_us = static_cast<int>(json_object_get_int_member(mux, "batched_push_timeout_us"));
    }
  }

  JsonArray* cameras = json_object_get_array_member(obj, "cameras");
  const int camera_count = static_cast<int>(json_array_get_length(cameras));

  // The chain must exist before any leg, because a leg links into the mux.
  // Batch size is fixed at build time from the camera count, so a Workflow
  // that gains or loses a camera is re-added and rebuilt — the mux cannot be
  // rebatched in place.
  if (branch.has_inference && !build_inference_chain(manager, branch, camera_count)) {
    branch.failed = true;
    teardown_inference_chain(manager, branch);
    emit_branch_state(branch, replacing ? "replacement_failed" : "failed");
    log_line("", "branch " + deployment_id + " could not build its inference chain");
    manager.branches.erase(candidate_key);
    return;
  }

  for (guint i = 0; i < json_array_get_length(cameras); ++i) {
    const std::string camera_key = json_array_get_string_element(cameras, i);
    auto source = manager.sources.find(camera_key);
    if (source == manager.sources.end() ||
        (!source->second->tee && !source->second->nvmm_tee)) {
      log_line(camera_key, "branch " + deployment_id + " references a camera with no active tee — skipping leg");
      continue;
    }
    if (!attach_branch_leg(manager, branch, *source->second)) {
      log_line(camera_key, "branch leg attach failed for " + deployment_id);
    }
  }

  // Commit the replacement only after the candidate is operational. Removing
  // the old branch while the candidate is present keeps shared decoders and
  // snapshot rings alive. Renaming a C++17 map node does not move the object,
  // so every probe user_data pointer remains valid.
  if (replacing) remove_branch_by_id(manager, deployment_id, false);
  auto candidate = manager.branches.extract(candidate_key);
  candidate.key() = deployment_id;
  manager.branches.insert(std::move(candidate));
  WorkflowBranch& committed = manager.branches.at(deployment_id);
  emit_branch_state(committed, "attached");
  log_line("", "attached branch deployment=" + deployment_id + " legs=" +
                   std::to_string(committed.legs.size()) +
                   (committed.has_inference ? " (inference)" : " (no model)"));
}

void handle_remove_branch(Manager& manager, JsonObject* obj) {
  if (!json_object_has_member(obj, "deployment_id")) return;
  remove_branch_by_id(manager, json_object_get_string_member(obj, "deployment_id"));
}

// Test-only fault injection for proving that a secondary model failure cannot
// take down its primary model, shared ingest, or a sibling Workflow. The
// command is unavailable unless the process was explicitly launched with the
// diagnostic environment flag; Edge Agent never sets this in production.
void handle_inject_secondary_failure(Manager& manager, JsonObject* obj) {
  if (g_strcmp0(g_getenv("AI_EDGE_TEST_FAULTS"), "1") != 0) {
    log_line("", "inject_secondary_failure rejected: test faults are disabled");
    return;
  }
  const std::string deployment_id = json_object_has_member(obj, "deployment_id")
      ? json_object_get_string_member(obj, "deployment_id") : "";
  const std::string tool_key = json_object_has_member(obj, "tool_key")
      ? json_object_get_string_member(obj, "tool_key") : "";
  auto branch = manager.branches.find(deployment_id);
  if (branch == manager.branches.end() || tool_key.empty()) {
    log_line("", "inject_secondary_failure rejected: deployment and tool_key are required");
    return;
  }
  for (size_t i = 1; i < branch->second.models.size(); ++i) {
    auto& model = branch->second.models[i];
    if (model.tool_key != tool_key) continue;
    fail_secondary(manager, branch->second, model, "injected test failure");
    return;
  }
  log_line("", "inject_secondary_failure rejected: secondary model not found");
}

// --- GigE / MVS camera control (config path) --------------------------------
//
// Directly-attached Hikrobot MVS cameras are discovered, read and configured
// here instead of by a per-operation `python3` subprocess in the Agent. One
// process owns the camera handle and a single worker thread serialises every
// SDK call, so the exclusive-open race that produced MV_E_ACCESS_DENIED
// (0x80000203) on Apply cannot happen. The blocking SDK calls (enum/open take
// seconds) never run on the GLib main loop.
//
//   {"op":"mvs_discover","request_id":R}
//   {"op":"mvs_read","request_id":R,"serial_number":..,"device_ip":..}
//   {"op":"mvs_apply","request_id":R,<settings>,"reset":b,"full_frame":b}
// ->{"type":"mvs_result","request_id":R,"ok":true,"data":{...}}
// ->{"type":"mvs_result","request_id":R,"ok":false,"error":".."}

void emit_mvs_result_ok(const std::string& request_id, JsonNode* data /* takes ownership */) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "mvs_result");
  json_builder_set_member_name(b, "request_id");
  json_builder_add_string_value(b, request_id.c_str());
  json_builder_set_member_name(b, "ok");
  json_builder_add_boolean_value(b, TRUE);
  json_builder_set_member_name(b, "data");
  if (data) {
    json_builder_add_value(b, data);  // consumes the node
  } else {
    json_builder_begin_object(b);
    json_builder_end_object(b);
  }
  json_builder_end_object(b);
  emit_json(b);
}

void emit_mvs_error(const std::string& request_id, const std::string& error) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "mvs_result");
  json_builder_set_member_name(b, "request_id");
  json_builder_add_string_value(b, request_id.c_str());
  json_builder_set_member_name(b, "ok");
  json_builder_add_boolean_value(b, FALSE);
  json_builder_set_member_name(b, "error");
  json_builder_add_string_value(b, redact_uris(error).c_str());
  json_builder_end_object(b);
  emit_json(b);
}

#ifdef HAVE_MVS
namespace mvs {

struct Request {
  std::string request_id;
  std::string op;  // discover | read | apply
  std::string serial_number;
  std::string device_ip;
  std::string pixel_format;
  double exposure_us{0}, gain_db{0}, frame_rate{0};
  double crop_x{0}, crop_y{0}, crop_w{0}, crop_h{0};
  int width{0}, height{0}, offset_x{0}, offset_y{0};
  bool reverse_x{false}, reverse_y{false};
  bool reset{false}, full_frame{false}, auto_config{false};
};

std::string cstr(const void* s) {
  return s ? std::string(reinterpret_cast<const char*>(s)) : std::string();
}

std::string ip_to_string(unsigned int ip) {
  char buf[16];
  std::snprintf(buf, sizeof(buf), "%u.%u.%u.%u", (ip >> 24) & 0xFFu, (ip >> 16) & 0xFFu,
                (ip >> 8) & 0xFFu, ip & 0xFFu);
  return std::string(buf);
}

int snap(double value, int inc, int lo, int hi) {
  if (inc <= 0) inc = 1;
  int v = static_cast<int>(std::lround(value / inc)) * inc;
  if (v < lo) v = lo;
  if (v > hi) v = hi;
  return v;
}

double round4(double v) { return std::round(v * 10000.0) / 10000.0; }

double get_float(void* h, const char* key) {
  MVCC_FLOATVALUE v;
  std::memset(&v, 0, sizeof(v));
  return MV_CC_GetFloatValue(h, key, &v) == MV_OK ? static_cast<double>(v.fCurValue) : 0.0;
}
struct IntMeta { int cur{0}, max{0}, inc{1}; };
IntMeta get_int(void* h, const char* key) {
  MVCC_INTVALUE v;
  std::memset(&v, 0, sizeof(v));
  if (MV_CC_GetIntValue(h, key, &v) != MV_OK) return IntMeta{};
  IntMeta m;
  m.cur = static_cast<int>(v.nCurValue);
  m.max = static_cast<int>(v.nMax);
  m.inc = v.nInc ? static_cast<int>(v.nInc) : 1;
  return m;
}
unsigned int get_enum(void* h, const char* key) {
  MVCC_ENUMVALUE v;
  std::memset(&v, 0, sizeof(v));
  return MV_CC_GetEnumValue(h, key, &v) == MV_OK ? v.nCurValue : 0u;
}
bool get_bool(void* h, const char* key) {
  bool v = false;
  return MV_CC_GetBoolValue(h, key, &v) == MV_OK ? v : false;
}

std::string pixfmt_name(unsigned int e) {
  switch (e) {
    case PixelType_Gvsp_Mono8: return "Mono8";
    case PixelType_Gvsp_BayerRG8: return "BayerRG8";
    case PixelType_Gvsp_RGB8_Packed: return "RGB8";
    default: return "";
  }
}
unsigned int pixfmt_value(const std::string& n) {
  if (n == "Mono8") return PixelType_Gvsp_Mono8;
  if (n == "BayerRG8") return PixelType_Gvsp_BayerRG8;
  if (n == "RGB8") return PixelType_Gvsp_RGB8_Packed;
  return 0u;
}

// Scoped MVS handle: CloseDevice + DestroyHandle on every exit path.
struct Handle {
  void* h{nullptr};
  ~Handle() {
    if (h) {
      MV_CC_CloseDevice(h);
      MV_CC_DestroyHandle(h);
    }
  }
};

bool enum_gige(MV_CC_DEVICE_INFO_LIST& list) {
  std::memset(&list, 0, sizeof(list));
  return MV_CC_EnumDevices(MV_GIGE_DEVICE, &list) == MV_OK;
}

// Opens the camera matching serial+ip with a short retry on ACCESS_DENIED — a
// preview process or another client may be a few hundred ms from releasing it.
int open_matching(Handle& cam, const std::string& serial, const std::string& ip,
                  std::string& err) {
  MV_CC_DEVICE_INFO_LIST list;
  if (!enum_gige(list)) {
    err = "MVS discovery failed";
    return -1;
  }
  MV_CC_DEVICE_INFO* match = nullptr;
  for (unsigned int i = 0; i < list.nDeviceNum; ++i) {
    MV_CC_DEVICE_INFO* d = list.pDeviceInfo[i];
    if (!d || d->nTLayerType != MV_GIGE_DEVICE) continue;
    const auto& g = d->SpecialInfo.stGigEInfo;
    if (cstr(g.chSerialNumber) == serial && ip_to_string(g.nCurrentIp) == ip) {
      match = d;
      break;
    }
  }
  if (!match) {
    err = "selected GigE camera is not currently discoverable";
    return -1;
  }
  if (MV_CC_CreateHandle(&cam.h, match) != MV_OK) {
    cam.h = nullptr;
    err = "create camera handle failed";
    return -1;
  }
  const unsigned int access_denied = MV_E_ACCESS_DENIED;
  int ret = static_cast<int>(access_denied);
  for (int attempt = 0; attempt < 4; ++attempt) {
    ret = MV_CC_OpenDevice(cam.h, MV_ACCESS_Exclusive, 0);
    if (ret == MV_OK || static_cast<unsigned int>(ret) != access_denied) break;
    g_usleep(400 * 1000);
  }
  if (ret != MV_OK) {
    char buf[96];
    std::snprintf(buf, sizeof(buf),
                  "open camera failed: 0x%x (stop any other camera client first)", ret);
    err = buf;
    MV_CC_DestroyHandle(cam.h);
    cam.h = nullptr;
    return -1;
  }
  return 0;
}

void run_discover(const std::string& rid) {
  MV_CC_DEVICE_INFO_LIST list;
  if (!enum_gige(list)) {
    emit_mvs_error(rid, "MVS discovery failed");
    return;
  }
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "devices");
  json_builder_begin_array(b);
  for (unsigned int i = 0; i < list.nDeviceNum; ++i) {
    MV_CC_DEVICE_INFO* d = list.pDeviceInfo[i];
    if (!d || d->nTLayerType != MV_GIGE_DEVICE) continue;
    const auto& g = d->SpecialInfo.stGigEInfo;
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "model");
    json_builder_add_string_value(b, cstr(g.chModelName).c_str());
    json_builder_set_member_name(b, "device_ip");
    json_builder_add_string_value(b, ip_to_string(g.nCurrentIp).c_str());
    json_builder_set_member_name(b, "serial_number");
    json_builder_add_string_value(b, cstr(g.chSerialNumber).c_str());
    json_builder_set_member_name(b, "nic_ip");
    json_builder_add_string_value(b, ip_to_string(g.nNetExport).c_str());
    json_builder_end_object(b);
  }
  json_builder_end_array(b);
  json_builder_end_object(b);
  JsonNode* data = json_builder_get_root(b);
  emit_mvs_result_ok(rid, data);
  g_object_unref(b);
}

void run_read(const Request& req) {
  Handle cam;
  std::string err;
  if (open_matching(cam, req.serial_number, req.device_ip, err) != 0) {
    emit_mvs_error(req.request_id, err);
    return;
  }
  void* h = cam.h;
  const double exposure = get_float(h, "ExposureTime");
  const double gain = get_float(h, "Gain");
  const double fps = get_float(h, "AcquisitionFrameRate");
  const std::string pixfmt = pixfmt_name(get_enum(h, "PixelFormat"));
  const IntMeta w = get_int(h, "Width");
  const IntMeta ht = get_int(h, "Height");
  const IntMeta ox = get_int(h, "OffsetX");
  const IntMeta oy = get_int(h, "OffsetY");
  int wmax = get_int(h, "WidthMax").cur;
  if (wmax <= 0) wmax = w.cur;
  int hmax = get_int(h, "HeightMax").cur;
  if (hmax <= 0) hmax = ht.cur;
  const bool rx = get_bool(h, "ReverseX");
  const bool ry = get_bool(h, "ReverseY");
  double cx = 0, cy = 0, cw = 0, ch = 0;
  if (wmax > 0 && hmax > 0 && !(w.cur >= wmax && ht.cur >= hmax)) {
    cx = round4(static_cast<double>(ox.cur) / wmax);
    cy = round4(static_cast<double>(oy.cur) / hmax);
    cw = round4(static_cast<double>(w.cur) / wmax);
    ch = round4(static_cast<double>(ht.cur) / hmax);
  }

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "device_ip");
  json_builder_add_string_value(b, req.device_ip.c_str());
  json_builder_set_member_name(b, "serial_number");
  json_builder_add_string_value(b, req.serial_number.c_str());
  json_builder_set_member_name(b, "exposure_us");
  json_builder_add_double_value(b, exposure);
  json_builder_set_member_name(b, "gain_db");
  json_builder_add_double_value(b, gain);
  json_builder_set_member_name(b, "frame_rate");
  json_builder_add_double_value(b, fps);
  json_builder_set_member_name(b, "pixel_format");
  json_builder_add_string_value(b, pixfmt.c_str());
  json_builder_set_member_name(b, "width");
  json_builder_add_int_value(b, w.cur);
  json_builder_set_member_name(b, "height");
  json_builder_add_int_value(b, ht.cur);
  json_builder_set_member_name(b, "offset_x");
  json_builder_add_int_value(b, ox.cur);
  json_builder_set_member_name(b, "offset_y");
  json_builder_add_int_value(b, oy.cur);
  json_builder_set_member_name(b, "width_max");
  json_builder_add_int_value(b, wmax);
  json_builder_set_member_name(b, "height_max");
  json_builder_add_int_value(b, hmax);
  json_builder_set_member_name(b, "crop_x");
  json_builder_add_double_value(b, cx);
  json_builder_set_member_name(b, "crop_y");
  json_builder_add_double_value(b, cy);
  json_builder_set_member_name(b, "crop_w");
  json_builder_add_double_value(b, cw);
  json_builder_set_member_name(b, "crop_h");
  json_builder_add_double_value(b, ch);
  json_builder_set_member_name(b, "reverse_x");
  json_builder_add_boolean_value(b, rx ? TRUE : FALSE);
  json_builder_set_member_name(b, "reverse_y");
  json_builder_add_boolean_value(b, ry ? TRUE : FALSE);
  json_builder_set_member_name(b, "warnings");
  json_builder_begin_array(b);
  json_builder_end_array(b);
  json_builder_end_object(b);
  JsonNode* data = json_builder_get_root(b);
  emit_mvs_result_ok(req.request_id, data);
  g_object_unref(b);
}

void run_apply(const Request& req) {
  Handle cam;
  std::string err;
  if (open_matching(cam, req.serial_number, req.device_ip, err) != 0) {
    emit_mvs_error(req.request_id, err);
    return;
  }
  void* h = cam.h;
  std::vector<std::string> applied, warnings;
  auto attempt = [&](const std::string& label, int ret) {
    if (ret == MV_OK) {
      applied.push_back(label);
    } else {
      char buf[128];
      std::snprintf(buf, sizeof(buf), "%s unsupported or rejected (0x%x)", label.c_str(), ret);
      warnings.push_back(buf);
    }
  };

  const int wmax_reset_x = get_int(h, "WidthMax").cur;
  const int hmax_reset_y = get_int(h, "HeightMax").cur;

  if (req.reset) {
    attempt("ExposureAuto continuous", MV_CC_SetEnumValue(h, "ExposureAuto", 2));
    attempt("GainAuto continuous", MV_CC_SetEnumValue(h, "GainAuto", 2));
    attempt("ReverseX off", MV_CC_SetBoolValue(h, "ReverseX", false));
    attempt("ReverseY off", MV_CC_SetBoolValue(h, "ReverseY", false));
    MV_CC_SetIntValue(h, "OffsetX", 0);
    MV_CC_SetIntValue(h, "OffsetY", 0);
    if (wmax_reset_x > 0)
      attempt("Full-frame width", MV_CC_SetIntValue(h, "Width", wmax_reset_x));
    if (hmax_reset_y > 0)
      attempt("Full-frame height", MV_CC_SetIntValue(h, "Height", hmax_reset_y));
  } else {
    if (req.exposure_us > 0) {
      attempt("ExposureAuto off", MV_CC_SetEnumValue(h, "ExposureAuto", 0));
      attempt("ExposureTime",
              MV_CC_SetFloatValue(h, "ExposureTime", static_cast<float>(req.exposure_us)));
    }
    if (req.gain_db > 0) {
      attempt("GainAuto off", MV_CC_SetEnumValue(h, "GainAuto", 0));
      attempt("Gain", MV_CC_SetFloatValue(h, "Gain", static_cast<float>(req.gain_db)));
    }
    if (req.frame_rate > 0) {
      attempt("AcquisitionFrameRateEnable",
              MV_CC_SetBoolValue(h, "AcquisitionFrameRateEnable", true));
      attempt("AcquisitionFrameRate",
              MV_CC_SetFloatValue(h, "AcquisitionFrameRate", static_cast<float>(req.frame_rate)));
    }
    if (!req.pixel_format.empty()) {
      const unsigned int pv = pixfmt_value(req.pixel_format);
      if (pv != 0)
        attempt("PixelFormat " + req.pixel_format, MV_CC_SetEnumValue(h, "PixelFormat", pv));
    }

    int wmax = get_int(h, "WidthMax").cur;
    if (wmax <= 0) wmax = get_int(h, "Width").max;
    int hmax = get_int(h, "HeightMax").cur;
    if (hmax <= 0) hmax = get_int(h, "Height").max;
    bool have_roi = false;
    double rw = 0, rh = 0, rx = 0, ry = 0;
    if (req.full_frame && wmax > 0 && hmax > 0) {
      rw = wmax;
      rh = hmax;
      have_roi = true;
    } else if (req.crop_w > 0 && req.crop_h > 0 && wmax > 0 && hmax > 0) {
      rw = req.crop_w * wmax;
      rh = req.crop_h * hmax;
      rx = req.crop_x * wmax;
      ry = req.crop_y * hmax;
      have_roi = true;
    } else if (req.width > 0 && req.height > 0) {
      rw = req.width;
      rh = req.height;
      rx = req.offset_x;
      ry = req.offset_y;
      have_roi = true;
    }
    if (have_roi) {
      const int winc = get_int(h, "Width").inc;
      const int hinc = get_int(h, "Height").inc;
      MV_CC_SetIntValue(h, "OffsetX", 0);
      MV_CC_SetIntValue(h, "OffsetY", 0);
      attempt("ROI width",
              MV_CC_SetIntValue(h, "Width", snap(rw, winc, winc, wmax > 0 ? wmax : winc)));
      attempt("ROI height",
              MV_CC_SetIntValue(h, "Height", snap(rh, hinc, hinc, hmax > 0 ? hmax : hinc)));
      const IntMeta oxm = get_int(h, "OffsetX");
      const IntMeta oym = get_int(h, "OffsetY");
      attempt("ROI offset X", MV_CC_SetIntValue(h, "OffsetX", snap(rx, oxm.inc, 0, oxm.max)));
      attempt("ROI offset Y", MV_CC_SetIntValue(h, "OffsetY", snap(ry, oym.inc, 0, oym.max)));
    }

    attempt("ReverseX", MV_CC_SetBoolValue(h, "ReverseX", req.reverse_x));
    attempt("ReverseY", MV_CC_SetBoolValue(h, "ReverseY", req.reverse_y));
  }

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "applied");
  json_builder_begin_array(b);
  for (const auto& s : applied) json_builder_add_string_value(b, s.c_str());
  json_builder_end_array(b);
  json_builder_set_member_name(b, "warnings");
  json_builder_begin_array(b);
  for (const auto& s : warnings) json_builder_add_string_value(b, s.c_str());
  json_builder_end_array(b);
  json_builder_end_object(b);
  JsonNode* data = json_builder_get_root(b);
  emit_mvs_result_ok(req.request_id, data);
  g_object_unref(b);
}

// Apply controls on the shared feed's existing camera handle. Geometry and
// pixel-format nodes are not writable while the camera is grabbing, so pause
// acquisition for those changes and restart it afterwards. appsrc notices the
// next frame dimensions and renegotiates its caps.
void run_live_apply(void* h, const Request& req) {
  std::vector<std::string> applied, warnings;
  auto attempt = [&](const std::string& label, int ret) {
    if (ret == MV_OK) applied.push_back(label);
    else {
      char buf[128];
      std::snprintf(buf, sizeof(buf), "%s unsupported or rejected (0x%x)", label.c_str(), ret);
      warnings.push_back(buf);
    }
  };
  const bool geometry_change = req.reset || req.full_frame ||
      (req.crop_w > 0 && req.crop_h > 0) || (req.width > 0 && req.height > 0) ||
      !req.pixel_format.empty();
  bool paused = false;
  if (geometry_change) {
    const int rc = MV_CC_StopGrabbing(h);
    if (rc == MV_OK) paused = true;
    else attempt("Pause acquisition for ROI", rc);
  }

  if (req.reset) {
    attempt("ExposureAuto continuous", MV_CC_SetEnumValue(h, "ExposureAuto", 2));
    attempt("GainAuto continuous", MV_CC_SetEnumValue(h, "GainAuto", 2));
    attempt("ReverseX off", MV_CC_SetBoolValue(h, "ReverseX", false));
    attempt("ReverseY off", MV_CC_SetBoolValue(h, "ReverseY", false));
    int wmax = get_int(h, "WidthMax").cur;
    if (wmax <= 0) wmax = get_int(h, "Width").max;
    int hmax = get_int(h, "HeightMax").cur;
    if (hmax <= 0) hmax = get_int(h, "Height").max;
    MV_CC_SetIntValue(h, "OffsetX", 0);
    MV_CC_SetIntValue(h, "OffsetY", 0);
    if (wmax > 0) attempt("Full-frame width", MV_CC_SetIntValue(h, "Width", wmax));
    if (hmax > 0) attempt("Full-frame height", MV_CC_SetIntValue(h, "Height", hmax));
  } else if (req.auto_config) {
    attempt("ExposureAuto continuous", MV_CC_SetEnumValue(h, "ExposureAuto", 2));
    attempt("GainAuto continuous", MV_CC_SetEnumValue(h, "GainAuto", 2));
  } else {
    if (req.exposure_us > 0) {
      attempt("ExposureAuto off", MV_CC_SetEnumValue(h, "ExposureAuto", 0));
      attempt("ExposureTime", MV_CC_SetFloatValue(h, "ExposureTime", static_cast<float>(req.exposure_us)));
    }
    attempt("GainAuto off", MV_CC_SetEnumValue(h, "GainAuto", 0));
    attempt("Gain", MV_CC_SetFloatValue(h, "Gain", static_cast<float>(std::max(0.0, req.gain_db))));

    if (req.frame_rate > 0) {
      attempt("AcquisitionFrameRateEnable", MV_CC_SetBoolValue(h, "AcquisitionFrameRateEnable", true));
      attempt("AcquisitionFrameRate", MV_CC_SetFloatValue(h, "AcquisitionFrameRate", static_cast<float>(req.frame_rate)));
    }
    if (!req.pixel_format.empty()) {
      const unsigned int pv = pixfmt_value(req.pixel_format);
      if (pv != 0) attempt("PixelFormat " + req.pixel_format, MV_CC_SetEnumValue(h, "PixelFormat", pv));
    }

    int wmax = get_int(h, "WidthMax").cur;
    if (wmax <= 0) wmax = get_int(h, "Width").max;
    int hmax = get_int(h, "HeightMax").cur;
    if (hmax <= 0) hmax = get_int(h, "Height").max;
    bool have_roi = false;
    double rw = 0, rh = 0, rx = 0, ry = 0;
    if (req.full_frame && wmax > 0 && hmax > 0) {
      rw = wmax; rh = hmax; have_roi = true;
    } else if (req.crop_w > 0 && req.crop_h > 0 && wmax > 0 && hmax > 0) {
      rw = req.crop_w * wmax; rh = req.crop_h * hmax;
      rx = req.crop_x * wmax; ry = req.crop_y * hmax; have_roi = true;
    } else if (req.width > 0 && req.height > 0) {
      rw = req.width; rh = req.height; rx = req.offset_x; ry = req.offset_y; have_roi = true;
    }
    if (have_roi) {
      const int winc = get_int(h, "Width").inc;
      const int hinc = get_int(h, "Height").inc;
      MV_CC_SetIntValue(h, "OffsetX", 0);
      MV_CC_SetIntValue(h, "OffsetY", 0);
      attempt("ROI width", MV_CC_SetIntValue(h, "Width", snap(rw, winc, winc, wmax)));
      attempt("ROI height", MV_CC_SetIntValue(h, "Height", snap(rh, hinc, hinc, hmax)));
      const IntMeta oxm = get_int(h, "OffsetX");
      const IntMeta oym = get_int(h, "OffsetY");
      attempt("ROI offset X", MV_CC_SetIntValue(h, "OffsetX", snap(rx, oxm.inc, 0, oxm.max)));
      attempt("ROI offset Y", MV_CC_SetIntValue(h, "OffsetY", snap(ry, oym.inc, 0, oym.max)));
    }
    attempt("ReverseX", MV_CC_SetBoolValue(h, "ReverseX", req.reverse_x));
    attempt("ReverseY", MV_CC_SetBoolValue(h, "ReverseY", req.reverse_y));
  }

  if (paused) {
    attempt("Resume acquisition", MV_CC_StartGrabbing(h));
  }
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "applied"); json_builder_begin_array(b);
  for (const auto& s : applied) json_builder_add_string_value(b, s.c_str());
  json_builder_end_array(b);
  json_builder_set_member_name(b, "warnings"); json_builder_begin_array(b);
  for (const auto& s : warnings) json_builder_add_string_value(b, s.c_str());
  json_builder_end_array(b); json_builder_end_object(b);
  emit_mvs_result_ok(req.request_id, json_builder_get_root(b));
  g_object_unref(b);
}

void run_live_apply_open(const Request& req) {
  Handle cam;
  std::string err;
  if (open_matching(cam, req.serial_number, req.device_ip, err) != 0) {
    emit_mvs_error(req.request_id, err);
    return;
  }
  run_live_apply(cam.h, req);
}

void run_live_read(void* h, const Request& req) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "exposure_us");
  json_builder_add_double_value(b, get_float(h, "ExposureTime"));
  json_builder_set_member_name(b, "gain_db");
  json_builder_add_double_value(b, get_float(h, "Gain"));
  json_builder_set_member_name(b, "frame_rate");
  json_builder_add_double_value(b, get_float(h, "AcquisitionFrameRate"));
  json_builder_set_member_name(b, "pixel_format");
  const std::string pixfmt = pixfmt_name(get_enum(h, "PixelFormat"));
  json_builder_add_string_value(b, pixfmt.c_str());
  json_builder_set_member_name(b, "trigger_mode_value");
  json_builder_add_int_value(b, static_cast<gint64>(get_enum(h, "TriggerMode")));
  json_builder_set_member_name(b, "trigger_source_value");
  json_builder_add_int_value(b, static_cast<gint64>(get_enum(h, "TriggerSource")));
  json_builder_set_member_name(b, "acquisition_frame_rate_enabled");
  json_builder_add_boolean_value(b, get_bool(h, "AcquisitionFrameRateEnable"));
  int wmax = get_int(h, "WidthMax").cur;
  int hmax = get_int(h, "HeightMax").cur;
  json_builder_set_member_name(b, "width_max");
  json_builder_add_int_value(b, wmax);
  json_builder_set_member_name(b, "height_max");
  json_builder_add_int_value(b, hmax);
  json_builder_end_object(b);
  emit_mvs_result_ok(req.request_id, json_builder_get_root(b));
  g_object_unref(b);
}

void run_live_read_open(const Request& req) {
  Handle cam; std::string err;
  if (open_matching(cam, req.serial_number, req.device_ip, err) != 0) { emit_mvs_error(req.request_id, err); return; }
  run_live_read(cam.h, req);
}

// One worker thread owns the camera. Every SDK call is serialised through it,
// so only one MV_CC_OpenDevice(MV_ACCESS_Exclusive) is ever in flight — and a
// live preview grab and a config apply can never race for the handle. When a
// preview is active the thread runs the grab loop and queued discover jobs
// wait; apply/read are rejected outright ("stop Live preview first").
class Worker {
 public:
  void start() { thread_ = std::thread([this] { loop(); }); }
  void stop() {
    {
      std::lock_guard<std::mutex> lk(m_);
      stop_ = true;
      preview_run_ = false;
    }
    cv_.notify_all();
    if (thread_.joinable()) thread_.join();
  }
  void submit(Request req) {
    {
      std::lock_guard<std::mutex> lk(m_);
      queue_.push_back(std::move(req));
    }
    cv_.notify_one();
  }

  // start_preview_feed / stop_preview_feed are called from the GLib main loop
  // (build_mvs_preview_session / teardown_preview). stop blocks until the grab
  // thread has released the camera and dropped its appsrc ref, so the caller
  // can then safely NULL and remove the appsrc element.
  void start_preview_feed(GstElement* appsrc, const Request& id, const std::string& session_id) {
    {
      std::lock_guard<std::mutex> lk(feed_mtx_);
      if (feed_appsrc_) gst_object_unref(feed_appsrc_);
      feed_appsrc_ = GST_ELEMENT(gst_object_ref(appsrc));
      feed_id_ = id;
      feed_session_ = session_id;
      feed_w_ = feed_h_ = 0;
      feed_logged_push_ = false;
    }
    {
      std::lock_guard<std::mutex> lk(m_);
      preview_run_ = true;
      preview_released_ = false;
    }
    cv_.notify_all();
  }
  void stop_preview_feed() {
    {
      std::lock_guard<std::mutex> lk(m_);
      if (!preview_run_) {
        // Never started (or already stopped) — still drop any appsrc ref.
        std::lock_guard<std::mutex> flk(feed_mtx_);
        if (feed_appsrc_) {
          gst_object_unref(feed_appsrc_);
          feed_appsrc_ = nullptr;
        }
        return;
      }
      preview_run_ = false;
    }
    cv_.notify_all();
    {
      std::unique_lock<std::mutex> lk(m_);
      released_cv_.wait_for(lk, std::chrono::seconds(3), [this] { return preview_released_; });
    }
    std::lock_guard<std::mutex> flk(feed_mtx_);
    if (feed_appsrc_) {
      gst_object_unref(feed_appsrc_);
      feed_appsrc_ = nullptr;
    }
  }

 private:
  bool preview_running() {
    std::lock_guard<std::mutex> lk(m_);
    return preview_run_;
  }

  // Opens + starts grabbing the feed camera. Returns nullptr and sets `err` on
  // failure. Caller owns the returned handle.
  void* open_feed_camera(std::string& err) {
    Request id;
    {
      std::lock_guard<std::mutex> lk(feed_mtx_);
      id = feed_id_;
    }
    Handle tmp;
    if (open_matching(tmp, id.serial_number, id.device_ip, err) != 0) return nullptr;
    void* h = tmp.h;
    tmp.h = nullptr;  // take ownership; ~Handle must not close it
    // Apply the persisted image settings to the same exclusive handle that
    // owns shared ingest. Previously add_camera forwarded only identity and
    // pixel format, so the feed silently used the camera's factory frame rate.
    if (id.exposure_us > 0) {
      MV_CC_SetEnumValue(h, "ExposureAuto", 0);
      MV_CC_SetFloatValue(h, "ExposureTime", static_cast<float>(id.exposure_us));
    }
    if (id.gain_db > 0) {
      MV_CC_SetEnumValue(h, "GainAuto", 0);
      MV_CC_SetFloatValue(h, "Gain", static_cast<float>(id.gain_db));
    }
    if (id.frame_rate > 0) {
      MV_CC_SetBoolValue(h, "AcquisitionFrameRateEnable", true);
      MV_CC_SetFloatValue(h, "AcquisitionFrameRate", static_cast<float>(id.frame_rate));
    }
    if (MV_CC_StartGrabbing(h) != MV_OK) {
      MV_CC_CloseDevice(h);
      MV_CC_DestroyHandle(h);
      err = "start grabbing failed";
      return nullptr;
    }
    log_line("mvs", "preview feed camera opened, grabbing frames");
    return h;
  }

  void close_feed_camera(void* h) {
    if (!h) return;
    MV_CC_StopGrabbing(h);
    MV_CC_CloseDevice(h);
    MV_CC_DestroyHandle(h);
  }

  // Grabs one frame, converts to BGR, and pushes it into the appsrc. Return the
  // SDK status so the owner can distinguish a normal frame from a disconnected
  // or stale handle. Some MVS errors return immediately instead of honoring the
  // 200 ms timeout; blindly retrying those used an entire CPU core forever.
  int grab_and_push(void* h) {
    const gint64 started = g_get_monotonic_time();
    MV_FRAME_OUT frame;
    std::memset(&frame, 0, sizeof(frame));
    const int grab_rc = MV_CC_GetImageBuffer(h, &frame, 200);
    const gint64 grabbed = g_get_monotonic_time();
    if (grab_rc != MV_OK) return grab_rc;
    const int w = frame.stFrameInfo.nWidth;
    const int hgt = frame.stFrameInfo.nHeight;
    if (w <= 0 || hgt <= 0) {
      MV_CC_FreeImageBuffer(h, &frame);
      return MV_OK;
    }
    std::vector<unsigned char> bgr(static_cast<size_t>(w) * hgt * 3);
    MV_CC_PIXEL_CONVERT_PARAM cvt;
    std::memset(&cvt, 0, sizeof(cvt));
    cvt.nWidth = static_cast<unsigned short>(w);
    cvt.nHeight = static_cast<unsigned short>(hgt);
    cvt.pSrcData = frame.pBufAddr;
    cvt.nSrcDataLen = frame.stFrameInfo.nFrameLen;
    cvt.enSrcPixelType = frame.stFrameInfo.enPixelType;
    cvt.enDstPixelType = PixelType_Gvsp_BGR8_Packed;
    cvt.pDstBuffer = bgr.data();
    cvt.nDstBufferSize = static_cast<unsigned int>(bgr.size());
    const int rc = MV_CC_ConvertPixelType(h, &cvt);
    const gint64 converted = g_get_monotonic_time();
    MV_CC_FreeImageBuffer(h, &frame);
    // Reject a short/oversized conversion before padding reads every row or
    // gst_buffer_fill copies the SDK-reported length from our host allocation.
    if (rc != MV_OK || cvt.nDstLen != bgr.size()) return rc != MV_OK ? rc : -1;

    // DeepStream's NvBufSurfTransform — used by nvstreammux to scale into the
    // batch and by nvinfer to scale into the network input — rejects a surface
    // whose luma width or height is not a multiple of 16. The RTSP path never
    // trips this because nvv4l2decoder always emits 16-aligned surfaces, but a
    // directly-attached GigE camera cropped to an arbitrary AOI (e.g. 2124x844,
    // both multiples of 4 but not of 16) makes nvinfer abort the whole branch
    // with "Buffer conversion failed" and then a CUDA 700 that takes the
    // process down. Pad the frame with black on the right and bottom up to the
    // next multiple of 16 and advertise the padded size downstream. The real
    // pixels stay 1:1 at the top-left, so detection coordinates still map
    // straight onto the operator's crop and the black margin yields nothing.
    auto round_up_16 = [](int v) { return (v + 15) & ~15; };
    const int pw = round_up_16(w);
    const int ph = round_up_16(hgt);
    const unsigned char* push_data = bgr.data();
    unsigned int push_len = cvt.nDstLen;
    std::vector<unsigned char> padded;
    if (pw != w || ph != hgt) {
      padded.assign(static_cast<size_t>(pw) * ph * 3, 0);
      const size_t src_stride = static_cast<size_t>(w) * 3;
      const size_t dst_stride = static_cast<size_t>(pw) * 3;
      for (int row = 0; row < hgt; ++row)
        std::memcpy(padded.data() + row * dst_stride, bgr.data() + row * src_stride, src_stride);
      push_data = padded.data();
      push_len = static_cast<unsigned int>(padded.size());
    }

    std::lock_guard<std::mutex> lk(feed_mtx_);
    if (!feed_appsrc_) return MV_OK;
    if (pw != feed_w_ || ph != feed_h_) {
      // x264enc refuses framerate 0/1, so declare a nominal rate; real timing
      // comes from appsrc do-timestamp regardless of the actual grab cadence.
      GstCaps* caps = gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING, "BGR", "width",
                                          G_TYPE_INT, pw, "height", G_TYPE_INT, ph, "framerate",
                                          GST_TYPE_FRACTION, 15, 1, "pixel-aspect-ratio",
                                          GST_TYPE_FRACTION, 1, 1, nullptr);
      gst_app_src_set_caps(GST_APP_SRC(feed_appsrc_), caps);
      gst_caps_unref(caps);
      feed_w_ = pw;
      feed_h_ = ph;
    }
    GstBuffer* buf = gst_buffer_new_allocate(nullptr, push_len, nullptr);
    gst_buffer_fill(buf, 0, push_data, push_len);
    const GstFlowReturn fr = gst_app_src_push_buffer(GST_APP_SRC(feed_appsrc_), buf);  // takes buf
    if (g_getenv("EDGE_MEDIA_DIAGNOSTICS")) {
      const gint64 finished = g_get_monotonic_time();
      if (!measure_since_) measure_since_ = started;
      ++measure_frames_;
      measure_grab_us_ += grabbed - started;
      measure_convert_us_ += converted - grabbed;
      measure_push_us_ += finished - converted;
      if (finished - measure_since_ >= 5000000) {
        log_line("mvs", "media-timing delivered_fps=" +
            std::to_string(measure_frames_ * 1e6 / (finished - measure_since_)) +
            " grab_ms=" + std::to_string(measure_grab_us_ / (1000.0 * measure_frames_)) +
            " convert_ms=" + std::to_string(measure_convert_us_ / (1000.0 * measure_frames_)) +
            " pad_push_ms=" + std::to_string(measure_push_us_ / (1000.0 * measure_frames_)));
        measure_since_ = finished;
        measure_frames_ = measure_grab_us_ = measure_convert_us_ = measure_push_us_ = 0;
      }
    }
    if (!feed_logged_push_) {
      feed_logged_push_ = true;
      log_line("mvs", "preview first frame pushed " + std::to_string(w) + "x" + std::to_string(hgt) +
                          (pw != w || ph != hgt
                               ? " padded to " + std::to_string(pw) + "x" + std::to_string(ph)
                               : "") +
                          " flow=" + std::to_string(static_cast<int>(fr)));
    }
    return fr == GST_FLOW_OK ? MV_OK : -2;
  }

  void loop() {
    MV_CC_Initialize();
    void* cam = nullptr;
    int consecutive_grab_failures = 0;
    for (;;) {
      Request job;
      bool have_job = false;
      bool want_preview = false;
      {
        std::unique_lock<std::mutex> lk(m_);
        if (!preview_run_) {
          cv_.wait_for(lk, std::chrono::milliseconds(200),
                       [this] { return stop_ || !queue_.empty() || preview_run_; });
        }
        if (stop_ && queue_.empty() && !preview_run_) break;
        want_preview = preview_run_;
        if (!queue_.empty() && (!want_preview || queue_.front().op == "live_apply" || queue_.front().op == "live_read")) {
          job = std::move(queue_.front());
          queue_.pop_front();
          have_job = true;
        }
      }

      if (want_preview) {
        if (!cam) {
          std::string err;
          cam = open_feed_camera(err);
          if (!cam) {
            std::string session;
            {
              std::lock_guard<std::mutex> lk(feed_mtx_);
              session = feed_session_;
            }
            emit_preview_state(session, "failed", err);
            log_line("mvs", "camera open failed; retrying in 2s: " + err);
            // Do not spin when Exclusive access is temporarily retained by a
            // killed process or the camera is rebooting. A later retry lets the
            // shared ingest recover without restarting edge-agent.
            std::unique_lock<std::mutex> lk(m_);
            cv_.wait_for(lk, std::chrono::seconds(2),
                         [this] { return stop_ || !preview_run_; });
            continue;
          }
          consecutive_grab_failures = 0;
        }
        if (cam && have_job && job.op == "live_apply") run_live_apply(cam, job);
        if (cam && have_job && job.op == "live_read") run_live_read(cam, job);
        if (cam) {
          const int rc = grab_and_push(cam);
          if (rc == MV_OK) {
            consecutive_grab_failures = 0;
          } else if (++consecutive_grab_failures >= 10) {
            std::ostringstream message;
            message << "frame grab repeatedly failed rc=0x" << std::hex
                    << static_cast<unsigned int>(rc) << "; reopening camera";
            log_line("mvs", message.str());
            close_feed_camera(cam);
            cam = nullptr;
            consecutive_grab_failures = 0;
            std::unique_lock<std::mutex> lk(m_);
            cv_.wait_for(lk, std::chrono::seconds(1),
                         [this] { return stop_ || !preview_run_; });
          } else {
            // Error paths in the SDK can return immediately. Bound retry CPU
            // even before the reconnect threshold is reached.
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
          }
        }
        continue;
      }

      // Preview not wanted: release the camera if we hold it and let a waiting
      // stop_preview_feed() return.
      if (cam) {
        close_feed_camera(cam);
        cam = nullptr;
      }
      {
        std::lock_guard<std::mutex> lk(m_);
        preview_released_ = true;
      }
      released_cv_.notify_all();

      if (have_job) {
        if (job.op == "discover") {
          run_discover(job.request_id);
        } else if (job.op == "read") {
          run_read(job);
        } else if (job.op == "apply") {
          run_apply(job);
        } else if (job.op == "live_apply") {
          run_live_apply_open(job);
        } else if (job.op == "live_read") {
          run_live_read_open(job);
        } else {
          emit_mvs_error(job.request_id, "unknown mvs op: " + job.op);
        }
      }
    }
    close_feed_camera(cam);
    MV_CC_Finalize();
  }

  std::thread thread_;
  std::mutex m_;
  std::condition_variable cv_;
  std::condition_variable released_cv_;
  std::deque<Request> queue_;
  bool stop_{false};
  bool preview_run_{false};
  bool preview_released_{true};

  std::mutex feed_mtx_;
  GstElement* feed_appsrc_{nullptr};
  Request feed_id_;
  std::string feed_session_;
  int feed_w_{0};
  int feed_h_{0};
  bool feed_logged_push_{false};
  // Owned exclusively by the MVS worker thread; diagnostics contain no media.
  gint64 measure_since_{}, measure_frames_{}, measure_grab_us_{}, measure_convert_us_{}, measure_push_us_{};

 public:
  // Reject check used from handle_mvs (main loop) — apply/read must not run
  // while a preview holds the camera.
  bool preview_active() { return preview_running(); }
};

Worker g_worker;

}  // namespace mvs
#endif  // HAVE_MVS

void mvs_stop_preview_feed() {
#ifdef HAVE_MVS
  mvs::g_worker.stop_preview_feed();
#endif
}

bool build_mvs_ingest_source(Manager& manager, CameraSource& source, JsonObject*) {
#ifndef HAVE_MVS
  (void)manager;
  source.last_error = "MVS SDK not built in";
  return false;
#else
  // The SDK worker currently owns one exclusive camera handle. Rejecting a
  // second MVS source is deterministic and avoids silently stealing the first
  // camera's feed; RTSP sources remain unlimited by this constraint.
  for (const auto& [key, candidate] : manager.sources) {
    if (key != source.spec.camera_key && candidate->spec.source_kind == "mvs" &&
        candidate->mvs_appsrc) {
      source.last_error = "only one MVS ingest source is supported per Edge";
      log_line(source.spec.camera_key, source.last_error);
      return false;
    }
  }

  const std::string name = "mvs-ingest-" + std::to_string(source.spec.source_id);
  GstElement* appsrc = gst_element_factory_make("appsrc", (name + "-src").c_str());
  GstElement* queue = gst_element_factory_make("queue", (name + "-queue").c_str());
  GstElement* cpu_convert = gst_element_factory_make("videoconvert", (name + "-cpu-convert").c_str());
  GstElement* cpu_caps = gst_element_factory_make("capsfilter", (name + "-cpu-caps").c_str());
  GstElement* nv_convert = gst_element_factory_make("nvvideoconvert", (name + "-nv-convert").c_str());
  GstElement* nv_caps = gst_element_factory_make("capsfilter", (name + "-nv-caps").c_str());
  GstElement* tee = gst_element_factory_make("tee", (name + "-nvmm-tee").c_str());
  GstElement* all[] = {appsrc, queue, cpu_convert, cpu_caps, nv_convert, nv_caps, tee};
  for (GstElement* element : all) {
    if (!element) {
      log_line(source.spec.camera_key, "missing MVS ingest GStreamer elements");
      for (GstElement* owned : all) if (owned) gst_object_unref(owned);
      return false;
    }
  }

  g_object_set(appsrc, "is-live", TRUE, "format", GST_FORMAT_TIME, "do-timestamp", TRUE,
               "block", FALSE, "max-buffers", static_cast<guint64>(2), nullptr);
  if (g_object_class_find_property(G_OBJECT_GET_CLASS(appsrc), "leaky-type"))
    g_object_set(appsrc, "leaky-type", 2 /* downstream */, nullptr);
  g_object_set(queue, "leaky", 2, "max-size-buffers", 2,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);
  g_object_set(tee, "allow-not-linked", TRUE, nullptr);

  GstCaps* host = gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING, "BGRx", nullptr);
  g_object_set(cpu_caps, "caps", host, nullptr);
  gst_caps_unref(host);
  GstCaps* nvmm = gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING, "NV12", nullptr);
  gst_caps_set_features(nvmm, 0, gst_caps_features_new("memory:NVMM", nullptr));
  g_object_set(nv_caps, "caps", nvmm, nullptr);
  gst_caps_unref(nvmm);

  gst_bin_add_many(GST_BIN(manager.pipeline), appsrc, queue, cpu_convert, cpu_caps,
                   nv_convert, nv_caps, tee, nullptr);
  if (!gst_element_link_many(appsrc, queue, cpu_convert, cpu_caps, nv_convert, nv_caps, tee, nullptr)) {
    log_line(source.spec.camera_key, "failed to link MVS raw -> NVMM ingest chain");
    for (GstElement* element : all) {
      gst_element_set_state(element, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), element);
    }
    return false;
  }
  for (GstElement* element : all) gst_element_sync_state_with_parent(element);

  source.mvs_appsrc = appsrc;
  source.mvs_queue = queue;
  source.mvs_cpu_convert = cpu_convert;
  source.mvs_nv_convert = nv_convert;
  source.mvs_caps = nv_caps;
  source.nvmm_tee = tee;
  source.codec = "raw";
  source.decode_codec = "raw";
  source.state = SourceState::Streaming;
  source.streaming_since_us = g_get_monotonic_time();

  // Keep the otherwise-unreferenced host capsfilter reachable for teardown.
  g_object_set_data(G_OBJECT(appsrc), "mvs-cpu-caps", cpu_caps);
  GstPad* appsrc_out = gst_element_get_static_pad(appsrc, "src");
  gst_pad_add_probe(appsrc_out, GST_PAD_PROBE_TYPE_BUFFER, monitor_probe, &source, nullptr);
  gst_object_unref(appsrc_out);
  GstPad* nv_out = gst_element_get_static_pad(nv_convert, "src");
  gst_pad_add_probe(nv_out, GST_PAD_PROBE_TYPE_BUFFER, decode_probe, &source, nullptr);
  gst_object_unref(nv_out);

  mvs::Request id;
  id.serial_number = source.spec.serial_number;
  id.device_ip = source.spec.device_ip;
  id.pixel_format = source.spec.pixel_format;
  id.exposure_us = source.spec.exposure_us;
  id.gain_db = source.spec.gain_db;
  id.frame_rate = source.spec.frame_rate;
  mvs::g_worker.start_preview_feed(appsrc, id, source.spec.camera_key);
  emit_state(source, "");
  log_line(source.spec.camera_key, "MVS raw source attached to shared NVMM ingest");
  attach_pending_legs(manager, source);
  return true;
#endif
}

void teardown_mvs_ingest_source(Manager& manager, CameraSource& source) {
  if (!source.mvs_appsrc) return;
  mvs_stop_preview_feed();
  GstElement* cpu_caps = GST_ELEMENT(g_object_get_data(G_OBJECT(source.mvs_appsrc), "mvs-cpu-caps"));
  for (GstElement* element : {source.nvmm_tee, source.mvs_caps, source.mvs_nv_convert,
                              cpu_caps, source.mvs_cpu_convert, source.mvs_queue,
                              source.mvs_appsrc}) {
    if (!element) continue;
    gst_element_set_state(element, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), element);
  }
  source.nvmm_tee = nullptr;
  source.mvs_caps = source.mvs_nv_convert = source.mvs_cpu_convert = nullptr;
  source.mvs_queue = source.mvs_appsrc = nullptr;
  source.codec.clear();
  source.decode_codec.clear();
  log_line(source.spec.camera_key, "MVS raw source stopped");
}

// build_mvs_preview_session builds a standalone WebRTC leg fed by the MVS grab
// thread, for a directly-attached GigE camera that is not in the ingest
// topology:
//
//   appsrc(BGR) -> queue -> videoconvert -> x264enc -> h264parse
//               -> rtph264pay -> capsfilter -> webrtcbin
//
// Media goes Edge -> browser directly, like the RTSP preview path; only the
// SDP/ICE signalling is relayed by the Agent.
bool build_mvs_preview_session(Manager& manager, JsonObject* obj, PreviewSession& session) {
#ifndef HAVE_MVS
  (void)manager;
  (void)obj;
  emit_preview_state(session.session_id, "failed", "MVS SDK not built in");
  return false;
#else
  mvs::Request id;
  id.serial_number = json_object_has_member(obj, "serial_number")
                         ? json_object_get_string_member(obj, "serial_number")
                         : "";
  id.device_ip = json_object_has_member(obj, "device_ip")
                     ? json_object_get_string_member(obj, "device_ip")
                     : "";
  if (id.serial_number.empty() || id.device_ip.empty()) {
    emit_preview_state(session.session_id, "failed", "GigE camera serial number and IP are required");
    return false;
  }

  const std::string name = "mvs-preview-" + session.session_id;
  GstElement* appsrc = gst_element_factory_make("appsrc", (name + "-src").c_str());
  GstElement* queue = gst_element_factory_make("queue", (name + "-queue").c_str());
  GstElement* convert = gst_element_factory_make("videoconvert", (name + "-convert").c_str());
  GstElement* scale = gst_element_factory_make("videoscale", (name + "-scale").c_str());
  GstElement* scaps = gst_element_factory_make("capsfilter", (name + "-scaps").c_str());
  GstElement* enc = gst_element_factory_make("x264enc", (name + "-enc").c_str());
  GstElement* parse = gst_element_factory_make("h264parse", (name + "-parse").c_str());
  GstElement* pay = gst_element_factory_make("rtph264pay", (name + "-pay").c_str());
  GstElement* caps = gst_element_factory_make("capsfilter", (name + "-caps").c_str());
  GstElement* webrtc = gst_element_factory_make("webrtcbin", (name + "-webrtc").c_str());
  GstElement* all[] = {appsrc, queue, convert, scale, scaps, enc, parse, pay, caps, webrtc};
  for (GstElement* e : all) {
    if (e) continue;
    log_line(session.camera_key, "missing GStreamer elements for MVS preview");
    for (GstElement* x : all)
      if (x) gst_object_unref(x);
    emit_preview_state(session.session_id, "failed", "preview elements unavailable on this device");
    return false;
  }

  g_object_set(appsrc, "is-live", TRUE, "format", GST_FORMAT_TIME, "do-timestamp", TRUE,
               "max-buffers", static_cast<guint64>(4), "block", FALSE, nullptr);
  if (g_object_class_find_property(G_OBJECT_GET_CLASS(appsrc), "leaky-type"))
    g_object_set(appsrc, "leaky-type", 2 /* downstream */, nullptr);
  g_object_set(queue, "leaky", 2, "max-size-buffers", kPreviewQueueBuffers, "max-size-bytes", 0,
               "max-size-time", static_cast<guint64>(0), nullptr);
  // Fixed 1280x720 I420: x264enc runs on the CPU here (no NVENC on this
  // target) and a 5 MP sensor frame would swamp it; the fixed even size also
  // pins the encoder to 4:2:0 (webrtcbin / browsers reject H.264 4:4:4, which
  // videoconvert would otherwise pick coming from BGR). add-borders letterboxes
  // any sensor aspect ratio into the box without distortion.
  g_object_set(scale, "add-borders", TRUE, nullptr);
  {
    GstCaps* sc = gst_caps_from_string(
        "video/x-raw,format=I420,width=1280,height=720,pixel-aspect-ratio=(fraction)1/1");
    g_object_set(scaps, "caps", sc, nullptr);
    gst_caps_unref(sc);
  }
  // zerolatency + ultrafast: this is a config-panel preview, not an archive.
  g_object_set(enc, "tune", 0x00000004, "speed-preset", 1, "key-int-max", 30, "bitrate", 2000,
               "bframes", 0, nullptr);
  g_object_set(parse, "config-interval", -1, nullptr);
  g_object_set(pay, "config-interval", -1, "pt", 96, "aggregate-mode", 2, nullptr);

  GstCaps* rtp_caps = gst_caps_from_string(
      "application/x-rtp,media=video,encoding-name=H264,payload=96,clock-rate=90000,"
      "packetization-mode=(string)1");
  g_object_set(caps, "caps", rtp_caps, nullptr);
  g_object_set(webrtc, "bundle-policy", 3 /* max-bundle */, "latency", 40, nullptr);

  gst_bin_add_many(GST_BIN(manager.pipeline), appsrc, queue, convert, scale, scaps, enc, parse, pay,
                   caps, webrtc, nullptr);

  auto fail = [&](const char* why) {
    gst_caps_unref(rtp_caps);
    for (GstElement* e : all) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    emit_preview_state(session.session_id, "failed", why);
    return false;
  };

  if (!gst_element_link_many(appsrc, queue, convert, scale, scaps, enc, parse, pay, caps, nullptr))
    return fail("MVS preview leg could not be linked");

  GstPad* webrtc_sink = gst_element_request_pad(
      webrtc, gst_element_class_get_pad_template(GST_ELEMENT_GET_CLASS(webrtc), "sink_%u"), "sink_0",
      rtp_caps);
  gst_caps_unref(rtp_caps);
  GstPad* caps_src = gst_element_get_static_pad(caps, "src");
  const bool webrtc_linked =
      webrtc_sink && gst_pad_link(caps_src, webrtc_sink) == GST_PAD_LINK_OK;
  gst_object_unref(caps_src);
  if (webrtc_sink) gst_object_unref(webrtc_sink);
  if (!webrtc_linked) {
    for (GstElement* e : all) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    emit_preview_state(session.session_id, "failed", "webrtcbin refused the media pad");
    return false;
  }

  g_signal_connect_data(webrtc, "on-negotiation-needed", G_CALLBACK(preview_on_negotiation_needed),
                        preview_ctx_new(session.session_id, webrtc), preview_ctx_free,
                        static_cast<GConnectFlags>(0));
  g_signal_connect_data(webrtc, "on-ice-candidate", G_CALLBACK(preview_on_ice_candidate),
                        preview_ctx_new(session.session_id, webrtc), preview_ctx_free,
                        static_cast<GConnectFlags>(0));
  g_signal_connect_data(webrtc, "notify::ice-connection-state", G_CALLBACK(preview_on_ice_state),
                        preview_ctx_new(session.session_id, webrtc), preview_ctx_free,
                        static_cast<GConnectFlags>(0));

  // This bin is attached to an already-PLAYING pipeline. Bring the downstream
  // side up first so appsrc cannot push its first MVS frame while the encoder
  // or WebRTC sink is still transitioning from NULL, which otherwise ends the
  // appsrc task permanently with GST_FLOW_NOT_NEGOTIATED.
  GstElement* downstream_first[] = {webrtc, caps, pay, parse, enc, scaps,
                                    scale,  convert, queue, appsrc};
  for (GstElement* e : downstream_first) gst_element_sync_state_with_parent(e);

  session.is_mvs = true;
  session.appsrc = appsrc;
  session.queue = queue;
  session.convert = convert;
  session.scale = scale;
  session.scaps = scaps;
  session.enc = enc;
  session.parse = parse;
  session.pay = pay;
  session.caps = caps;
  session.webrtc = webrtc;
  session.started_us = g_get_monotonic_time();

  mvs::g_worker.start_preview_feed(appsrc, id, session.session_id);
  log_line(session.camera_key, "MVS preview session " + session.session_id + " attached");
  return true;
#endif
}

void handle_mvs(Manager& /*manager*/, const std::string& op, JsonObject* obj) {
  const std::string rid = json_object_has_member(obj, "request_id")
                              ? json_object_get_string_member(obj, "request_id")
                              : "";
#ifndef HAVE_MVS
  (void)op;
  emit_mvs_error(rid, "MVS SDK not built in");
#else
  mvs::Request req;
  req.request_id = rid;
  req.op = op.substr(4);  // strip "mvs_"
  auto s = [&](const char* k) {
    return json_object_has_member(obj, k) ? std::string(json_object_get_string_member(obj, k))
                                          : std::string();
  };
  // Read numbers via the node so an integer-valued JSON member (e.g. exposure_us:4500)
  // coerces cleanly instead of tripping json-glib's type-check warning.
  auto d = [&](const char* k) -> double {
    if (!json_object_has_member(obj, k)) return 0.0;
    JsonNode* n = json_object_get_member(obj, k);
    return (n && JSON_NODE_HOLDS_VALUE(n)) ? json_node_get_double(n) : 0.0;
  };
  auto i = [&](const char* k) { return static_cast<int>(std::lround(d(k))); };
  auto boolean = [&](const char* k) {
    return json_object_has_member(obj, k) && json_object_get_boolean_member(obj, k);
  };
  req.serial_number = s("serial_number");
  req.device_ip = s("device_ip");
  req.pixel_format = s("pixel_format");
  req.exposure_us = d("exposure_us");
  req.gain_db = d("gain_db");
  req.frame_rate = d("frame_rate");
  req.crop_x = d("crop_x");
  req.crop_y = d("crop_y");
  req.crop_w = d("crop_w");
  req.crop_h = d("crop_h");
  req.width = i("width");
  req.height = i("height");
  req.offset_x = i("offset_x");
  req.offset_y = i("offset_y");
  req.reverse_x = boolean("reverse_x");
  req.reverse_y = boolean("reverse_y");
  req.reset = boolean("reset");
  req.full_frame = boolean("full_frame");
  req.auto_config = boolean("auto_config");
  if ((req.op == "read" || req.op == "apply" || req.op == "live_apply" || req.op == "live_read") &&
      (req.serial_number.empty() || req.device_ip.empty())) {
    emit_mvs_error(rid, "GigE camera serial number and IP are required");
    return;
  }
  if ((req.op == "read" || req.op == "apply") && mvs::g_worker.preview_active()) {
    // The shared MVS ingest feed owns the exclusive camera handle for the
    // lifetime of a Workflow. Route config through that owner instead of
    // asking the operator to stop inference just to change exposure/gain.
    req.op = req.op == "read" ? "live_read" : "live_apply";
  }
  mvs::g_worker.submit(std::move(req));
#endif
}

void handle_remove_camera(Manager& manager, JsonObject* obj) {
  if (!json_object_has_member(obj, "camera_key")) return;
  const std::string camera_key = json_object_get_string_member(obj, "camera_key");
  auto it = manager.sources.find(camera_key);
  if (it == manager.sources.end()) return;
  CameraSource& source = *it->second;
  if (source.retry_timeout_id != 0) {
    g_source_remove(source.retry_timeout_id);
    source.retry_timeout_id = 0;
  }
  // Branch legs on this camera go first — they reference the NVMM tee. Their
  // snapshot_sources entries point at the CameraSource about to be destroyed,
  // so they must be dropped here too or the zone probe would be left holding a
  // dangling pointer.
  for (auto& [deployment_id, branch] : manager.branches) {
    branch.snapshot_sources.erase(source.spec.source_id);
    auto leg = branch.legs.find(camera_key);
    if (leg != branch.legs.end()) {
      detach_branch_leg(manager, leg->second);
      branch.legs.erase(leg);
      emit_branch_state(branch, "camera_detached");
    }
  }
  // Viewers hang off the encoded tee, so they must go before it does —
  // otherwise the tee is destroyed under a live peer connection.
  for (auto preview = manager.previews.begin(); preview != manager.previews.end();) {
    if (preview->second->camera_key != camera_key) {
      ++preview;
      continue;
    }
    const std::string session_id = preview->second->session_id;
    teardown_preview(manager, *preview->second);
    preview = manager.previews.erase(preview);
    {
      std::lock_guard<std::mutex> lock(manager.preview_mutex);
      manager.overlay_subscriptions.erase(session_id);
    }
    emit_preview_state(session_id, "closed", "camera removed");
  }
  // Then the snapshot ring, preview transcode, decode and evidence — the first
  // three hang off the NVMM tee, the last off the encoded tee removed below.
  teardown_snapshot_leg(manager, source);
  teardown_preview_transcode(manager, source);
  if (source.spec.source_kind == "mvs") {
    teardown_mvs_ingest_source(manager, source);
  } else {
    teardown_decode(manager, source);
  }
  teardown_evidence(manager, source);
  teardown_source_bin(manager, source);
  for (GstElement* element : {source.tee, source.monitor_queue, source.monitor_sink}) {
    if (!element) continue;
    gst_element_set_state(element, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), element);
  }
  source.tee = source.monitor_queue = source.monitor_sink = nullptr;
  manager.sources.erase(it);
  log_line(camera_key, "removed camera source");
}

// --- preview control ---------------------------------------------------------

void stop_preview_session(Manager& manager, const std::string& session_id,
                          const std::string& reason) {
  auto it = manager.previews.find(session_id);
  if (it == manager.previews.end()) return;
  const std::string camera_key = it->second->camera_key;
  teardown_preview(manager, *it->second);
  manager.previews.erase(it);
  {
    std::lock_guard<std::mutex> lock(manager.preview_mutex);
    manager.overlay_subscriptions.erase(session_id);
  }
  emit_preview_state(session_id, "closed", reason);

  // The last viewer of an H.265 camera should hand back its encoder and — if no
  // Workflow needs it either — its decoder, rather than transcoding into a tee
  // nobody reads.
  auto source = manager.sources.find(camera_key);
  if (source != manager.sources.end() && !camera_has_previews(manager, camera_key)) {
    teardown_preview_transcode(manager, *source->second);
    release_decode_if_idle(manager, *source->second);
  }
}

void handle_start_preview(Manager& manager, JsonObject* obj) {
  const std::string session_id =
      json_object_has_member(obj, "session_id") ? json_object_get_string_member(obj, "session_id") : "";
  const std::string camera_key =
      json_object_has_member(obj, "camera_key") ? json_object_get_string_member(obj, "camera_key") : "";
  const std::string preview_mode =
      json_object_has_member(obj, "preview_mode") ? json_object_get_string_member(obj, "preview_mode") : "raw";
  const std::string deployment_id =
      json_object_has_member(obj, "deployment_id") ? json_object_get_string_member(obj, "deployment_id") : "";
  if (session_id.empty() || camera_key.empty()) {
    log_line("", "start_preview rejected: session_id and camera_key are required");
    return;
  }
  // Restarting an existing id replaces it rather than leaking the old leg — the
  // Agent retries a session whose offer was lost, and that must be idempotent.
  if (manager.previews.count(session_id)) {
    stop_preview_session(manager, session_id, "restarted");
  }

  // A directly-attached GigE/MVS camera is not in the ingest topology: the
  // Agent flags it with source_kind:"mvs" and carries the camera identity in
  // the same op. Its leg is fed by the MVS grab thread, not a tee tap.
  const std::string source_kind =
      json_object_has_member(obj, "source_kind") ? json_object_get_string_member(obj, "source_kind") : "";
  if (source_kind == "mvs") {
    // Once an MVS camera is part of the ingest topology, preview must attach
    // to that shared raw feed. Opening a standalone SDK handle would either
    // steal the worker from inference or fail MV_ACCESS_Exclusive.
    auto shared = manager.sources.find(camera_key);
    const bool dbg_shared_ok = shared != manager.sources.end();
    log_line(camera_key, "overlay-dbg start_preview mvs session=" + session_id.substr(0, 8) +
                             " mode=" + preview_mode + " deployment=" + deployment_id +
                             " shared_source=" + (dbg_shared_ok ? "found" : "MISSING") +
                             " shared_kind=" +
                             (dbg_shared_ok ? shared->second->spec.source_kind : std::string("-")) +
                             " branch_exists=" +
                             (manager.branches.count(deployment_id) ? "yes" : "NO"));
    if (shared != manager.sources.end() && shared->second->spec.source_kind == "mvs") {
      auto session = std::make_unique<PreviewSession>();
      session->session_id = session_id;
      session->camera_key = camera_key;
      session->mode = preview_mode;
      session->deployment_id = deployment_id;
      if (!build_preview_session(manager, *shared->second, *session)) return;
      manager.previews[session_id] = std::move(session);
      if (preview_mode == "ai") {
        std::lock_guard<std::mutex> lock(manager.preview_mutex);
        manager.overlay_subscriptions[session_id] = OverlaySubscription{camera_key, deployment_id, 0};
        log_line(camera_key,
                 "overlay-dbg shared-feed AI preview: overlay subscription registered for deployment=" +
                     deployment_id);
      }
      return;
    }
    log_line(camera_key,
             "overlay-dbg MVS standalone raw fallback — AI overlay NOT available (requested mode=" +
                 preview_mode + ")");
    auto session = std::make_unique<PreviewSession>();
    session->session_id = session_id;
    session->camera_key = camera_key;
    session->mode = "raw";
    if (!build_mvs_preview_session(manager, obj, *session)) return;
    manager.previews[session_id] = std::move(session);
    return;
  }

  auto source = manager.sources.find(camera_key);
  if (source == manager.sources.end()) {
    emit_preview_state(session_id, "failed", "camera is not configured on this Edge");
    return;
  }
  if (preview_mode != "raw" && preview_mode != "ai") {
    emit_preview_state(session_id, "failed", "unsupported preview mode");
    return;
  }
  if (preview_mode == "ai") {
    auto branch = manager.branches.find(deployment_id);
    if (deployment_id.empty() || branch == manager.branches.end() ||
        (!branch->second.camera_keys.empty() &&
         std::none_of(branch->second.camera_keys.begin(), branch->second.camera_keys.end(),
                      [&](const auto& item) { return item.second == camera_key; }))) {
      emit_preview_state(session_id, "failed", "AI preview Workflow is not running for this camera");
      return;
    }
  }

  auto session = std::make_unique<PreviewSession>();
  session->session_id = session_id;
  session->camera_key = camera_key;
  session->mode = preview_mode;
  session->deployment_id = deployment_id;
  if (!build_preview_session(manager, *source->second, *session)) {
    // build_preview_session has already reported why and cleaned up.
    return;
  }
  manager.previews[session_id] = std::move(session);
  if (preview_mode == "ai") {
    std::lock_guard<std::mutex> lock(manager.preview_mutex);
    manager.overlay_subscriptions[session_id] = OverlaySubscription{camera_key, deployment_id, 0};
  }
}

void handle_preview_answer(Manager& manager, JsonObject* obj) {
  const std::string session_id =
      json_object_has_member(obj, "session_id") ? json_object_get_string_member(obj, "session_id") : "";
  const std::string sdp_text =
      json_object_has_member(obj, "sdp") ? json_object_get_string_member(obj, "sdp") : "";
  auto it = manager.previews.find(session_id);
  if (it == manager.previews.end() || !it->second->webrtc) return;
  if (sdp_text.empty()) {
    emit_preview_state(session_id, "failed", "empty answer");
    return;
  }

  GstSDPMessage* sdp = nullptr;
  if (gst_sdp_message_new(&sdp) != GST_SDP_OK) return;
  if (gst_sdp_message_parse_buffer(reinterpret_cast<const guint8*>(sdp_text.c_str()),
                                   static_cast<guint>(sdp_text.size()), sdp) != GST_SDP_OK) {
    gst_sdp_message_free(sdp);
    emit_preview_state(session_id, "failed", "answer is not valid SDP");
    return;
  }
  GstWebRTCSessionDescription* answer =
      gst_webrtc_session_description_new(GST_WEBRTC_SDP_TYPE_ANSWER, sdp);
  GstPromise* promise = gst_promise_new();
  g_signal_emit_by_name(it->second->webrtc, "set-remote-description", answer, promise);
  gst_promise_interrupt(promise);
  gst_promise_unref(promise);
  gst_webrtc_session_description_free(answer);
  log_line(it->second->camera_key, "preview session " + session_id + " accepted browser answer");
}

void handle_preview_ice(Manager& manager, JsonObject* obj) {
  const std::string session_id =
      json_object_has_member(obj, "session_id") ? json_object_get_string_member(obj, "session_id") : "";
  auto it = manager.previews.find(session_id);
  if (it == manager.previews.end() || !it->second->webrtc) return;
  const std::string candidate =
      json_object_has_member(obj, "candidate") ? json_object_get_string_member(obj, "candidate") : "";
  const guint mline = json_object_has_member(obj, "mline")
                          ? static_cast<guint>(json_object_get_int_member(obj, "mline"))
                          : 0;
  log_line(it->second->camera_key, "preview session " + session_id +
                                       " browser ICE candidate=" +
                                       (candidate.empty() ? "<end>" : candidate));
  // An empty candidate is the browser's end-of-candidates marker; webrtcbin
  // takes NULL for that, and passing "" instead makes it log a parse failure.
  g_signal_emit_by_name(it->second->webrtc, "add-ice-candidate", mline,
                        candidate.empty() ? nullptr : candidate.c_str());
}

void handle_stop_preview(Manager& manager, JsonObject* obj) {
  if (!json_object_has_member(obj, "session_id")) return;
  stop_preview_session(manager, json_object_get_string_member(obj, "session_id"), "stopped");
}

gboolean stdin_ready(GIOChannel* channel, GIOCondition condition, gpointer user_data) {
  auto& manager = *static_cast<Manager*>(user_data);
  if (condition & (G_IO_HUP | G_IO_ERR)) {
    // Supervisor went away; a headless ingest process must not outlive it.
    log_line("", "control channel closed — shutting down");
    manager.shutting_down = true;
    g_main_loop_quit(manager.loop);
    return G_SOURCE_REMOVE;
  }
  gchar* line = nullptr;
  gsize length = 0;
  GError* error = nullptr;
  const GIOStatus status = g_io_channel_read_line(channel, &line, &length, nullptr, &error);
  if (status == G_IO_STATUS_EOF) {
    log_line("", "control channel EOF — shutting down");
    manager.shutting_down = true;
    g_main_loop_quit(manager.loop);
    g_clear_error(&error);
    return G_SOURCE_REMOVE;
  }
  if (status != G_IO_STATUS_NORMAL || !line) {
    g_clear_error(&error);
    return G_SOURCE_CONTINUE;
  }

  JsonParser* parser = json_parser_new();
  if (json_parser_load_from_data(parser, line, static_cast<gssize>(length), nullptr) &&
      json_parser_get_root(parser) && JSON_NODE_HOLDS_OBJECT(json_parser_get_root(parser))) {
    JsonObject* obj = json_node_get_object(json_parser_get_root(parser));
    const gchar* op = json_object_has_member(obj, "op") ? json_object_get_string_member(obj, "op") : "";
    if (g_strcmp0(op, "add_camera") == 0) {
      handle_add_camera(manager, obj);
    } else if (g_strcmp0(op, "remove_camera") == 0) {
      handle_remove_camera(manager, obj);
    } else if (g_strcmp0(op, "add_branch") == 0) {
      handle_add_branch(manager, obj);
    } else if (g_strcmp0(op, "remove_branch") == 0) {
      handle_remove_branch(manager, obj);
    } else if (g_strcmp0(op, "inject_secondary_failure") == 0) {
      handle_inject_secondary_failure(manager, obj);
    } else if (g_strcmp0(op, "mvs_discover") == 0 || g_strcmp0(op, "mvs_read") == 0 ||
               g_strcmp0(op, "mvs_apply") == 0 || g_strcmp0(op, "mvs_live_apply") == 0 ||
               g_strcmp0(op, "mvs_live_read") == 0) {
      handle_mvs(manager, op, obj);
    } else if (g_strcmp0(op, "start_preview") == 0) {
      handle_start_preview(manager, obj);
    } else if (g_strcmp0(op, "preview_answer") == 0) {
      handle_preview_answer(manager, obj);
    } else if (g_strcmp0(op, "preview_ice") == 0) {
      handle_preview_ice(manager, obj);
    } else if (g_strcmp0(op, "stop_preview") == 0) {
      handle_stop_preview(manager, obj);
    } else if (g_strcmp0(op, "shutdown") == 0) {
      manager.shutting_down = true;
      g_main_loop_quit(manager.loop);
    } else {
      log_line("", std::string("unknown control op: ") + (op ? op : ""));
    }
  } else {
    log_line("", "discarding malformed control line");
  }
  g_object_unref(parser);
  g_free(line);
  return G_SOURCE_CONTINUE;
}

bool pose_parser_self_test() {
  constexpr int features = 56;
  constexpr int candidates = 12;
  std::vector<float> raw(features * candidates, 0.0F);
  auto set = [&](int feature, int candidate, float value) {
    raw[feature * candidates + candidate] = value;
  };
  for (int candidate = 0; candidate < candidates; ++candidate) {
    const float x = 30.0F + static_cast<float>(candidate % 4) * 150.0F;
    const float y = 40.0F + static_cast<float>(candidate / 4) * 180.0F;
    set(0, candidate, x);
    set(1, candidate, y);
    set(2, candidate, 40.0F);
    set(3, candidate, 80.0F);
    set(4, candidate, 0.9F);
    for (int keypoint = 0; keypoint < 17; ++keypoint) {
      set(5 + keypoint * 3, candidate, x);
      set(6 + keypoint * 3, candidate, y);
      set(7 + keypoint * 3, candidate, 0.8F);
    }
  }
  NvDsInferLayerInfo raw_layer{};
  raw_layer.buffer = raw.data();
  raw_layer.inferDims.numDims = 2;
  raw_layer.inferDims.d[0] = features;
  raw_layer.inferDims.d[1] = candidates;
  auto parsed = parse_pose_tensor(raw_layer, 0, 0.5F, 0.45F, 10);
  if (parsed.size() != 10 || parsed[0].keypoints.size() != 17) return false;

  constexpr int end_features = 57;
  std::vector<float> end_to_end(end_features, 0.0F);
  end_to_end[0] = 10.0F;
  end_to_end[1] = 20.0F;
  end_to_end[2] = 110.0F;
  end_to_end[3] = 220.0F;
  end_to_end[4] = 0.95F;
  for (int keypoint = 0; keypoint < 17; ++keypoint) {
    end_to_end[6 + keypoint * 3] = 20.0F;
    end_to_end[7 + keypoint * 3] = 30.0F;
    end_to_end[8 + keypoint * 3] = 0.7F;
  }
  NvDsInferLayerInfo end_layer{};
  end_layer.buffer = end_to_end.data();
  end_layer.inferDims.numDims = 2;
  end_layer.inferDims.d[0] = 1;
  end_layer.inferDims.d[1] = end_features;
  parsed = parse_pose_tensor(end_layer, 0, 0.5F, 0.45F, 10);
  return parsed.size() == 1 && parsed[0].keypoints.size() == 17 &&
         std::abs(parsed[0].width - 100.0F) < 0.001F;
}

bool fatal_cuda_error_self_test() {
  return is_fatal_cuda_error("cudaErrorIllegalAddress", "") &&
         is_fatal_cuda_error("TensorRT failure", "CUDA error 700: an illegal memory access") &&
         is_fatal_cuda_error("failure", "cuda_err_no: 700") &&
         is_fatal_gpu_pipeline_error("Buffer conversion failed", "",
                                     "branch-deployment-candidate-1-infer-0") &&
         !is_fatal_gpu_pipeline_error("Buffer conversion failed", "", "camera-convert") &&
         !is_fatal_gpu_pipeline_error("camera disconnected", "resource temporarily unavailable",
                                      "camera-source");
}

}  // namespace

int main(int argc, char** argv) {
  // Camera ingest is LAN-only by definition; GIO's GSocketClient honors
  // proxy environment variables, and a host-level corporate proxy silently
  // reroutes (and kills) every RTSP connect. Confirmed live on a Jetson with
  // /etc/environment proxies whose no_proxy did not cover the camera subnet.
  for (const char* name : {"http_proxy", "https_proxy", "all_proxy",
                           "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"}) {
    g_unsetenv(name);
  }
  gst_init(&argc, &argv);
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
