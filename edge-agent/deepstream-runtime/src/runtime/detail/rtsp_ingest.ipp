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
