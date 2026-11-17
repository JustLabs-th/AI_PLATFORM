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
bool encode_host_snapshot(CameraSource& source, GstClockTime target_pts,
                          std::vector<guint8>& jpeg, GstClockTime& chosen);

std::string write_snapshot_for_pts(CameraSource& source, GstClockTime target_pts) {
  if (source.snapshot_dir.empty()) return "";
  std::vector<guint8> jpeg;
  GstClockTime chosen = GST_CLOCK_TIME_NONE;
  if (source.host_snapshots.load()) {
    if (!encode_host_snapshot(source, target_pts, jpeg, chosen)) return "";
  } else {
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

// snapshot_dir_for places a camera's exact-frame JPEGs on tmpfs. Frame events
// can carry one up to five times a second and most are never claimed, so
// writing them to the Edge's flash would wear it for nothing; the Agent copies
// the few it claims into its on-disk evidence area. Bounded by
// prune_snapshot_dir (kSnapshotMaxFiles).
std::string snapshot_dir_for(const CameraSource& source) {
  const char* root = g_getenv("EDGE_SNAPSHOT_DIR");
  return std::string(root && *root ? root : "/dev/shm/ai-edge-snapshots") + "/camera-" +
         std::to_string(source.spec.source_id);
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
  source.snapshot_dir = snapshot_dir_for(source);
  log_line(source.spec.camera_key, "exact-frame snapshots ready (" + source.snapshot_dir + ")");
  return true;
}

void stop_host_snapshots(CameraSource& source);

void teardown_snapshot_leg(Manager& manager, CameraSource& source) {
  stop_host_snapshots(source);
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

// --- GigE exact-frame snapshots (host memory, CPU JPEG) ----------------------
//
// A GigE frame starts life as the host BGR buffer the MVS thread pushes into
// appsrc; the pipeline uploads it to NVMM on the GPU. Encoding snapshots from
// the NVMM tee needs another GPU consumer of those uploaded surfaces, and on
// 2026-09-25 that consumer (nvvideoconvert GPU copy -> nvjpegenc) made nvinfer
// fail with cudaErrorIllegalAddress within minutes. The host buffer already
// holds the same pixels, so keep references to the last few (keyed by the PTS
// appsrc stamped, which is the buf_pts nvinfer reports) and encode on the CPU
// only when an event asks: no GPU work, no NVMM consumer.

constexpr size_t kHostSnapshotFrames = 12;

GstPadProbeReturn host_frame_probe(GstPad* pad, GstPadProbeInfo* info, gpointer user_data) {
  if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) return GST_PAD_PROBE_OK;
  auto* source = static_cast<CameraSource*>(user_data);
  GstBuffer* buffer = GST_PAD_PROBE_INFO_BUFFER(info);
  if (!source->host_snapshots.load() || !buffer || !GST_BUFFER_PTS_IS_VALID(buffer))
    return GST_PAD_PROBE_OK;
  GstCaps* caps = gst_pad_get_current_caps(pad);
  std::lock_guard<std::mutex> lock(source->host_frames_mutex);
  // Re-check under the lock: stop_host_snapshots clears the ring under it, and
  // a buffer added after that clear would never be released.
  if (!source->host_snapshots.load()) {
    if (caps) gst_caps_unref(caps);
    return GST_PAD_PROBE_OK;
  }
  if (caps) {
    gst_caps_replace(&source->host_frame_caps, caps);
    gst_caps_unref(caps);
  }
  source->host_frames.emplace_back(GST_BUFFER_PTS(buffer), gst_buffer_ref(buffer));
  while (source->host_frames.size() > kHostSnapshotFrames) {
    gst_buffer_unref(source->host_frames.front().second);
    source->host_frames.pop_front();
  }
  return GST_PAD_PROBE_OK;
}

// ensure_host_jpeg_encoder builds the private appsrc -> jpegenc -> appsink
// pipeline. Separate from the ingest pipeline so a slow or failed encode can
// never stall ingest; the caller holds host_jpeg_mutex.
bool ensure_host_jpeg_encoder(CameraSource& source) {
  if (source.host_jpeg_pipeline) return true;
  const std::string name = "camera-" + std::to_string(source.spec.source_id) + "-host-jpeg";
  GstElement* pipeline = gst_pipeline_new(name.c_str());
  GstElement* src = gst_element_factory_make("appsrc", nullptr);
  GstElement* encoder = gst_element_factory_make("jpegenc", nullptr);
  GstElement* sink = gst_element_factory_make("appsink", nullptr);
  if (!pipeline || !src || !encoder || !sink) {
    log_line(source.spec.camera_key, "missing GStreamer elements for GigE snapshots (appsrc/jpegenc/appsink)");
    for (GstElement* e : {pipeline, src, encoder, sink}) if (e) gst_object_unref(e);
    return false;
  }
  g_object_set(src, "format", GST_FORMAT_TIME, "is-live", FALSE, "block", FALSE, nullptr);
  g_object_set(encoder, "quality", 90, nullptr);
  g_object_set(sink, "sync", FALSE, "max-buffers", 1, "drop", FALSE, "emit-signals", FALSE, nullptr);
  gst_bin_add_many(GST_BIN(pipeline), src, encoder, sink, nullptr);
  if (!gst_element_link_many(src, encoder, sink, nullptr) ||
      gst_element_set_state(pipeline, GST_STATE_PLAYING) == GST_STATE_CHANGE_FAILURE) {
    log_line(source.spec.camera_key, "could not start the GigE snapshot encoder");
    gst_element_set_state(pipeline, GST_STATE_NULL);
    gst_object_unref(pipeline);
    return false;
  }
  source.host_jpeg_pipeline = pipeline;
  source.host_jpeg_src = src;
  source.host_jpeg_sink = sink;
  return true;
}

void destroy_host_jpeg_encoder(CameraSource& source) {
  std::lock_guard<std::mutex> lock(source.host_jpeg_mutex);
  if (!source.host_jpeg_pipeline) return;
  gst_element_set_state(source.host_jpeg_pipeline, GST_STATE_NULL);
  gst_object_unref(source.host_jpeg_pipeline);
  source.host_jpeg_pipeline = source.host_jpeg_src = source.host_jpeg_sink = nullptr;
}

// encode_host_snapshot picks the buffered host frame nearest target_pts and
// encodes it. Runs on the branch's streaming thread; one 1600x1120 encode is a
// few milliseconds, and frame events are rate-limited to 5/s per camera.
bool encode_host_snapshot(CameraSource& source, GstClockTime target_pts,
                          std::vector<guint8>& jpeg, GstClockTime& chosen) {
  GstBuffer* frame = nullptr;
  GstCaps* caps = nullptr;
  {
    std::lock_guard<std::mutex> lock(source.host_frames_mutex);
    if (source.host_frames.empty() || !source.host_frame_caps) return false;
    const std::pair<GstClockTime, GstBuffer*>* best = nullptr;
    GstClockTime best_delta = GST_CLOCK_TIME_NONE;
    for (const auto& entry : source.host_frames) {
      const GstClockTime delta =
          entry.first > target_pts ? entry.first - target_pts : target_pts - entry.first;
      if (!best || delta < best_delta) {
        best = &entry;
        best_delta = delta;
      }
    }
    chosen = best->first;
    frame = gst_buffer_ref(best->second);
    caps = gst_caps_ref(source.host_frame_caps);
  }

  const gint64 started = g_get_monotonic_time();
  bool ok = false;
  {
    std::lock_guard<std::mutex> lock(source.host_jpeg_mutex);
    if (ensure_host_jpeg_encoder(source)) {
      gst_app_src_set_caps(GST_APP_SRC(source.host_jpeg_src), caps);
      // Shallow copy (shares the pixel memory) so the ingest buffer's own
      // timestamps never reach the encoder's segment.
      GstBuffer* input = gst_buffer_copy(frame);
      GST_BUFFER_PTS(input) = GST_BUFFER_DTS(input) = GST_CLOCK_TIME_NONE;
      if (gst_app_src_push_buffer(GST_APP_SRC(source.host_jpeg_src), input) == GST_FLOW_OK) {
        GstSample* sample =
            gst_app_sink_try_pull_sample(GST_APP_SINK(source.host_jpeg_sink), 500 * GST_MSECOND);
        if (sample) {
          GstBuffer* out = gst_sample_get_buffer(sample);
          GstMapInfo map;
          if (out && gst_buffer_map(out, &map, GST_MAP_READ)) {
            jpeg.assign(map.data, map.data + map.size);
            gst_buffer_unmap(out, &map);
            ok = !jpeg.empty();
          }
          gst_sample_unref(sample);
        }
      }
      if (!ok) {
        // A wedged encoder would fail every later snapshot too; rebuild it.
        gst_element_set_state(source.host_jpeg_pipeline, GST_STATE_NULL);
        gst_object_unref(source.host_jpeg_pipeline);
        source.host_jpeg_pipeline = source.host_jpeg_src = source.host_jpeg_sink = nullptr;
      }
    }
  }
  gst_buffer_unref(frame);
  gst_caps_unref(caps);
  if (!ok) {
    log_line(source.spec.camera_key, "GigE snapshot encode failed");
    return false;
  }
  if (source.host_jpeg_logged < 3) {
    ++source.host_jpeg_logged;
    log_line(source.spec.camera_key,
             "GigE snapshot encoded in " +
                 std::to_string((g_get_monotonic_time() - started) / 1000) + " ms (" +
                 std::to_string(jpeg.size() / 1024) + " KiB)");
  }
  return true;
}

// ensure_host_snapshots starts keeping host frames for a GigE camera.
bool ensure_host_snapshots(CameraSource& source) {
  if (source.host_snapshots.load()) return true;
  if (!source.mvs_appsrc) return false;
  GstPad* pad = gst_element_get_static_pad(source.mvs_appsrc, "src");
  if (!pad) return false;
  source.snapshot_dir = snapshot_dir_for(source);
  source.host_snapshots.store(true);
  source.host_frame_probe_id =
      gst_pad_add_probe(pad, GST_PAD_PROBE_TYPE_BUFFER, host_frame_probe, &source, nullptr);
  gst_object_unref(pad);
  source.host_jpeg_logged = 0;
  log_line(source.spec.camera_key,
           "exact-frame snapshots ready (" + source.snapshot_dir + ", host frames, CPU JPEG)");
  return true;
}

void stop_host_snapshots(CameraSource& source) {
  if (!source.host_snapshots.exchange(false)) return;
  if (source.host_frame_probe_id && source.mvs_appsrc) {
    if (GstPad* pad = gst_element_get_static_pad(source.mvs_appsrc, "src")) {
      gst_pad_remove_probe(pad, source.host_frame_probe_id);
      gst_object_unref(pad);
    }
  }
  source.host_frame_probe_id = 0;
  {
    std::lock_guard<std::mutex> lock(source.host_frames_mutex);
    for (auto& entry : source.host_frames) gst_buffer_unref(entry.second);
    source.host_frames.clear();
    if (source.host_frame_caps) {
      gst_caps_unref(source.host_frame_caps);
      source.host_frame_caps = nullptr;
    }
  }
  destroy_host_jpeg_encoder(source);
  log_line(source.spec.camera_key, "exact-frame snapshots stopped (host frames)");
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
// A camera with a warm Workflow decoder uses shared transcode instead, so its
// viewers are not dependent on that GOP. Preview-only passthrough keeps this cost.
constexpr int kPreviewQueueBuffers = 30;
// Bounded so a forgotten tab cannot hold a session forever if every layer above
// fails to expire it. The Backend's idle/hard expiry is the real control.
constexpr int kPreviewMaxLifetimeSec = 30 * 60;

