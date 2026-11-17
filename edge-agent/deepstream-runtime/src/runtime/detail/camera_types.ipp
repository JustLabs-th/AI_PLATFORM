struct CameraSpec
{
  std::string camera_key;
  std::string uri; // secret: never logged, never serialized
  std::string source_kind{"rtsp"};
  std::string serial_number;
  std::string device_ip;
  std::string pixel_format;
  double exposure_us{0}, gain_db{0}, frame_rate{0};
  int latency_ms{100};
  int source_id{-1};
};

// gst_element_get_request_pad was renamed in 1.20 (JetPack 6.2 target); the
// old name is still needed for 1.16 (JetPack 5 fleet) and warns there.
GstPad *request_pad(GstElement *element, const char *template_name)
{
#if GST_CHECK_VERSION(1, 20, 0)
  return gst_element_request_pad_simple(element, template_name);
#else
  return gst_element_get_request_pad(element, template_name);
#endif
}

enum class SourceState
{
  Connecting,
  Streaming,
  Stalled,
  Reconnecting
};

const char *state_name(SourceState state)
{
  switch (state)
  {
  case SourceState::Connecting:
    return "connecting";
  case SourceState::Streaming:
    return "streaming";
  case SourceState::Stalled:
    return "stalled";
  case SourceState::Reconnecting:
    return "reconnecting";
  }
  return "unknown";
}

struct CameraSource
{
  CameraSpec spec;
  GstElement *bin{}; // rtspsrc->depay->parse; replaced on reconnect
  // The tee and its monitor leg live at PIPELINE level and persist across
  // source-bin reconnects, so attached Workflow branches never observe a
  // camera reconnect (invariant: reconnects must not disturb branches).
  GstElement *tee{};
  GstElement *monitor_queue{};
  GstElement *monitor_sink{};
  SourceState state{SourceState::Connecting};
  std::string codec; // "h264" | "h265" | "" until negotiated

  // Shared decode, built once per camera and reused by every Workflow branch:
  //   encoded tee -> decode_queue -> decoder -> nvmm_queue -> nvmm_tee
  // It also lives at PIPELINE level, so a camera reconnect swaps only the
  // source bin and attached branches keep their decoded feed.
  // Built lazily on the first branch attach: a camera that exists only for
  // preview or evidence must not occupy a hardware decoder session.
  GstElement *decode_queue{};
  GstElement *decoder{};
  GstElement *nvmm_queue{};
  GstElement *nvmm_tee{};
  GstPad *decode_tee_pad{}; // request pad on the encoded tee feeding decode
  std::string decode_codec; // codec the current decoder was built for

  // MVS raw source: appsrc(BGR host memory) -> videoconvert ->
  // nvvideoconvert -> NVMM tee. These are separate from the RTSP encoded
  // source/decode members because no codec or hardware decoder is involved.
  GstElement *mvs_appsrc{};
  GstElement *mvs_queue{};
  GstElement *mvs_cpu_convert{};
  GstElement *mvs_nv_convert{};
  GstElement *mvs_caps{};

  // Evidence recording: encoded tee -> queue -> splitmuxsink, writing rolling
  // 1s segments directly to the Agent-owned buffer directory. Lives at
  // PIPELINE level like the tee itself — built once per camera, independent
  // of any Workflow branch, and unaffected by source-bin reconnects. Empty
  // evidence_dir means the Agent has not requested recording for this camera.
  GstElement *evidence_queue{};
  GstElement *evidence_sink{}; // splitmuxsink
  GstPad *evidence_tee_pad{};  // request pad on the encoded tee
  std::string evidence_dir;
  guint evidence_max_files{}; // 0 -> kEvidenceDefaultMaxFiles
  gint64 evidence_segments{}; // cumulative, written from format-location

  // Browser-compatible preview source for cameras whose own codec is not one
  // browsers accept over WebRTC (H.265):
  //   NVMM tee -> queue -> nvvideoconvert -> videoconvert -> videoscale
  //            -> x264enc/nvv4l2h264enc -> h264parse -> tee
  // Built once per camera and shared by every viewer, for the same reason
  // decode is shared: NVENC sessions are a small fixed hardware resource, and
  // one encoder per viewer would exhaust them at three or four people watching.
  // H.264 cameras with a Workflow decoder also reuse this path so late viewers
  // do not wait for the camera's next keyframe. Preview-only H.264 attaches to
  // the encoded tee without allocating a decoder or encoder.
  GstElement *preview_convert{};
  GstElement *preview_cpu_convert{};
  GstElement *preview_scale{};
  GstElement *preview_encoder{};
  GstElement *preview_parse{};
  GstElement *preview_tee{};
  GstPad *preview_tee_pad{}; // request pad on the NVMM tee
  bool preview_input_logged{};
  bool preview_output_logged{};

  // Exact-frame snapshots: NVMM tee -> queue -> nvjpegenc -> appsink, keeping
  // the last few decoded frames as JPEGs so a zone event can be matched to the
  // frame that actually produced it rather than seeking into recorded video
  // and landing on whatever keyframe is nearest. Full source resolution,
  // because it taps the tee before the per-Workflow mux scales anything.
  // Built lazily: only a branch with zones can produce an event that needs one.
  GstElement *snapshot_queue{};
  GstElement *snapshot_encoder{};
  GstElement *snapshot_sink{}; // appsink
  GstPad *snapshot_tee_pad{};  // request pad on the NVMM tee
  std::string snapshot_dir;    // tmpfs, see snapshot_dir_for
  // GigE cameras: exact frames are kept as the host BGR buffers the MVS
  // thread pushes (refs, keyed by PTS) and JPEG-encoded on the CPU only when
  // an event asks. See ensure_host_snapshots.
  std::atomic<bool> host_snapshots{false};
  gulong host_frame_probe_id{0};
  std::mutex host_frames_mutex;
  std::deque<std::pair<GstClockTime, GstBuffer*>> host_frames;
  GstCaps* host_frame_caps{};  // guarded by host_frames_mutex
  std::mutex host_jpeg_mutex;
  GstElement* host_jpeg_pipeline{};  // appsrc -> jpegenc -> appsink, guarded by host_jpeg_mutex
  GstElement* host_jpeg_src{};
  GstElement* host_jpeg_sink{};
  int host_jpeg_logged{0};
  // Written by the appsink's streaming thread, read by the zone probe's
  // streaming thread — different threads, so this needs a real lock rather
  // than the atomics used for the plain counters elsewhere.
  std::mutex snapshot_mutex;
  std::deque<std::pair<GstClockTime, std::vector<guint8>>> snapshot_ring;
  gint64 snapshots_written{};
  gint64 decoded_frames{}; // written from the decoder's streaming thread
  gint64 prev_decoded_frames{};
  gint64 preview_frames{};
  gint64 prev_preview_frames{};

  // Stats counters, written from streaming threads via pad probe.
  gint64 buffers_total{};
  gint64 bytes_total{};
  gint64 last_buffer_us{}; // g_get_monotonic_time() of last buffer

  // Deltas snapshotted by the stats tick (main loop only).
  gint64 prev_buffers{};
  gint64 prev_bytes{};
  gint64 prev_stats_us{};

  int reconnects{};
  int backoff_attempts{};
  guint retry_timeout_id{}; // pending reconnect g_timeout, 0 if none
  gint64 streaming_since_us{};
  std::string last_error; // already redacted
  guint64 bin_seq{};      // distinguishes rebuilt bins with equal names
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
