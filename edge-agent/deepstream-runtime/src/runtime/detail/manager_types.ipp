// One Image Measure node (ADR 009) of a Workflow branch. Evaluated on the
// host frame whose PTS matches the reference model's result, inside the
// streaming thread that emits that model's frame events, so only this
// branch's own (leaky) leg can be slowed by it — never ingest or decode.
struct BranchMeasure {
  std::string tool_key;
  std::string operation{"line_distance"};
  std::string camera_key;
  std::string reference_model;
  // Normalized bounding box of the ROI polygon; the line is searched in it.
  double roi_x0{0}, roi_y0{0}, roi_x1{1}, roi_y1{1};
  measure::LineDistanceParams params;
  int every_n_frames{1};
  // source_id -> frame events seen; owned by the reference model's thread.
  std::map<int, gint64> opportunities;
  int logged{0};
};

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
  // Scale on the GPU in nvstreammux and nvinfer: set for a branch fed by a
  // GigE camera whose frames are uploaded on the GPU (compute_hw.ipp).
  bool gpu_scaling{false};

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
  // Last time a frame carried a primary detection (or, before any, the first
  // frame seen), per source, and whether the "nothing detected" event for the
  // current empty stretch has already been sent.
  std::map<int, gint64> last_primary_object_seen_us;
  std::map<int, bool> primary_empty_reported;
  std::vector<BranchMeasure> measures;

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
  // A ref on the viewer's "overlay" WebRTC data channel, or null. Released by
  // erase_overlay_subscription; the streaming thread takes its own ref per send.
  GObject* channel{};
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
