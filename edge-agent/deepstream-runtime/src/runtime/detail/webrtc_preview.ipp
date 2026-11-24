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
  guint stats_timer{0};  // periodic WebRTC stats log (see start_preview_stats)
  // AI preview: the "overlay" data channel carrying overlay metadata straight to the
  // browser on the same connection as the video (owned ref; null for raw/still).
  GObject* overlay_channel{};
};

// Signal handlers run on webrtcbin's own threads, where the PreviewSession may
// already have been destroyed by a stop_preview on the main loop. So a handler
// never dereferences the session: it carries its own copy of the id and a
// weak ref on the element, both released by the closure's destroy notify.
// A strong ref here creates a cycle: webrtcbin owns the signal closure,
// whose context then keeps webrtcbin (and ICE sockets/fds) alive forever.
struct PreviewSignalCtx {
  std::string session_id;
  GWeakRef webrtc;
  // Only the on-negotiation-needed context uses this: a preview is one fixed
  // send-only stream, so exactly one offer is ever valid per session.
  std::atomic<bool> offered{false};
};

void preview_ctx_free(gpointer data, GClosure*) {
  auto* ctx = static_cast<PreviewSignalCtx*>(data);
  g_weak_ref_clear(&ctx->webrtc);
  delete ctx;
}

PreviewSignalCtx* preview_ctx_new(const std::string& session_id, GstElement* webrtc) {
  auto* ctx = new PreviewSignalCtx();
  ctx->session_id = session_id;
  g_weak_ref_init(&ctx->webrtc, G_OBJECT(webrtc));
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
  if (!offer) {
    emit_preview_state(ctx->session_id, "failed", "webrtcbin produced no offer");
    gst_promise_unref(promise);
    return;
  }

  auto* webrtc = GST_ELEMENT(g_weak_ref_get(&ctx->webrtc));
  if (!webrtc) {
    gst_webrtc_session_description_free(offer);
    gst_promise_unref(promise);
    return;
  }

  GstPromise* local = gst_promise_new();
  g_signal_emit_by_name(webrtc, "set-local-description", offer, local);
  gst_promise_interrupt(local);
  gst_promise_unref(local);

  gchar* text = gst_sdp_message_as_text(offer->sdp);
  // camera_key is not available on this thread; the Agent already knows which
  // camera the session belongs to, so the offer carries the id alone.
  emit_preview_offer(ctx->session_id, "", text ? text : "");
  g_free(text);
  gst_webrtc_session_description_free(offer);
  gst_object_unref(webrtc);
  // This promise owns a separate context; stop_preview may already have
  // destroyed the signal closure which initiated create-offer.
  gst_promise_unref(promise);
}

void preview_on_negotiation_needed(GstElement* webrtc, gpointer user_data) {
  auto* ctx = static_cast<PreviewSignalCtx*>(user_data);
  // webrtcbin can raise negotiation-needed again after the first offer (e.g.
  // once media caps settle). A second offer reaches a browser that has already
  // answered and fails there with "order of m-lines in subsequent offer doesn't
  // match", which tore the session down (seen 2026-09-25). The media never
  // changes within a session, so keep the first negotiation.
  if (ctx->offered.exchange(true)) {
    log_line("", "preview session " + ctx->session_id + " ignoring repeated negotiation-needed");
    return;
  }
  GstPromise* promise = gst_promise_new_with_change_func(
      preview_on_offer_created, preview_ctx_new(ctx->session_id, webrtc),
      [](gpointer data) { preview_ctx_free(data, nullptr); });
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

// --- per-viewer WebRTC stats log ----------------------------------------------
//
// Every 5 s, log what this Edge sent and what the browser reported back in RTCP
// (loss, RTT, jitter, keyframe/NACK requests). A browser that stops receiving —
// the "ICE failed" and black-flicker reports on /live — shows up here as rising
// loss or as receiver reports that stop changing, which the Edge otherwise never
// notices because its own ICE state stays "connected".

std::string stats_number(const GstStructure* s, const char* field) {
  const GValue* v = gst_structure_get_value(s, field);
  if (!v) return "-";
  if (G_VALUE_HOLDS_UINT64(v)) return std::to_string(g_value_get_uint64(v));
  if (G_VALUE_HOLDS_INT64(v)) return std::to_string(g_value_get_int64(v));
  if (G_VALUE_HOLDS_UINT(v)) return std::to_string(g_value_get_uint(v));
  if (G_VALUE_HOLDS_INT(v)) return std::to_string(g_value_get_int(v));
  if (G_VALUE_HOLDS_DOUBLE(v)) {
    char buf[32];
    g_snprintf(buf, sizeof(buf), "%.4f", g_value_get_double(v));
    return buf;
  }
  return "?";
}

void preview_on_stats(GstPromise* promise, gpointer user_data) {
  std::unique_ptr<std::string> session_id(static_cast<std::string*>(user_data));
  if (gst_promise_wait(promise) != GST_PROMISE_RESULT_REPLIED) {
    gst_promise_unref(promise);
    return;
  }
  const GstStructure* reply = gst_promise_get_reply(promise);
  std::string sent = "outbound=none", remote = "browser_report=none";
  const gint n = reply ? gst_structure_n_fields(reply) : 0;
  for (gint i = 0; i < n; ++i) {
    const GValue* value = gst_structure_get_value(reply, gst_structure_nth_field_name(reply, i));
    if (!value || !GST_VALUE_HOLDS_STRUCTURE(value)) continue;
    const GstStructure* stat = gst_value_get_structure(value);
    const std::string kind = gst_structure_get_name(stat);
    if (kind == "outbound-rtp") {
      sent = "sent_packets=" + stats_number(stat, "packets-sent") + " sent_bytes=" +
             stats_number(stat, "bytes-sent") + " pli=" + stats_number(stat, "pli-count") +
             " nack=" + stats_number(stat, "nack-count");
    } else if (kind == "remote-inbound-rtp") {
      remote = "browser_lost=" + stats_number(stat, "packets-lost") + " browser_fraction_lost=" +
               stats_number(stat, "fraction-lost") + " rtt=" + stats_number(stat, "round-trip-time") +
               " jitter=" + stats_number(stat, "jitter");
    }
  }
  log_line("", "preview session " + *session_id + " stats " + sent + " " + remote);
  gst_promise_unref(promise);
}

gboolean preview_stats_tick(gpointer user_data) {
  auto* ctx = static_cast<PreviewSignalCtx*>(user_data);
  auto* webrtc = GST_ELEMENT(g_weak_ref_get(&ctx->webrtc));
  if (!webrtc) return G_SOURCE_REMOVE;
  GstPromise* promise = gst_promise_new_with_change_func(
      preview_on_stats, new std::string(ctx->session_id), nullptr);
  g_signal_emit_by_name(webrtc, "get-stats", nullptr, promise);
  gst_object_unref(webrtc);
  return G_SOURCE_CONTINUE;
}

void start_preview_stats(PreviewSession& session) {
  if (!session.webrtc) return;
  session.stats_timer = g_timeout_add_seconds_full(
      G_PRIORITY_DEFAULT, 5, preview_stats_tick, preview_ctx_new(session.session_id, session.webrtc),
      [](gpointer data) { preview_ctx_free(data, nullptr); });
}

void stop_preview_stats(PreviewSession& session) {
  if (session.stats_timer) g_source_remove(session.stats_timer);
  session.stats_timer = 0;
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
// A "still" session (zone editor frame grab) keeps the camera's own resolution for
// the couple of seconds it lives, so it gets the bitrate to match.
constexpr guint kPreviewStillBitrate = 8000000;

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

// Builds the shared decoded-frame -> H.264 preview source. H.265 needs it for
// browser compatibility; H.264 Workflows reuse it to avoid waiting for a new
// camera keyframe when a viewer joins an already-running decoder.
// Requires decode, which it does not build itself: callers hold the decision
// about whether this camera is allowed to occupy a decoder session.
// full_resolution (a "still" session) skips the 1280x720 cap. The transcode is shared by
// every viewer of the camera, so it only takes effect when the transcode is created for
// that session; a viewer that joins an existing 720p transcode keeps getting 720p.
bool ensure_preview_transcode(Manager& manager, CameraSource& source, bool full_resolution = false) {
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
  // A GigE feed is uploaded into NVMM on the GPU, and those surfaces are only
  // reliably readable on the GPU (see branch_needs_gpu_scaling). Converting
  // here on the default VIC engine made preview frames black while the
  // camera's own frames were clean (verified 2026-09-25 on edge-8gb-tl5).
  if (source.mvs_nv_convert) use_gpu_for_upload(convert);

  // Orin Nano has no NVENC. In that case nvvideoconvert downloads the NVMM
  // surface to host memory, then ordinary videoconvert/videoscale negotiate
  // the browser-safe I420 format consumed by x264enc. Asking nvvideoconvert to
  // do the download, colour conversion, and scaling in one step produced a
  // valid WebRTC connection but no decodable media.
  GstCaps* scaled = full_resolution
      ? gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING,
                            hardware_encoder ? "NV12" : "I420", nullptr)
      : gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING,
                            hardware_encoder ? "NV12" : "I420",
                            "width", G_TYPE_INT, kPreviewMaxWidth,
                            "height", G_TYPE_INT, kPreviewMaxHeight, nullptr);
  const guint preview_bitrate = full_resolution ? kPreviewStillBitrate : kPreviewBitrate;
  if (hardware_encoder)
    gst_caps_set_features(scaled, 0, gst_caps_features_new("memory:NVMM", nullptr));
  g_object_set(caps, "caps", scaled, nullptr);
  gst_caps_unref(scaled);

  // insert-sps-pps matters as much here as config-interval does on the
  // passthrough path: without it a viewer joining between IDRs never receives
  // parameter sets and shows nothing at all.
  if (hardware_encoder) {
    g_object_set(encoder,
                 "bitrate", preview_bitrate,
                 "insert-sps-pps", TRUE,
                 "idrinterval", kPreviewIdrInterval,
                 "iframeinterval", kPreviewIdrInterval,
                 "maxperf-enable", TRUE,
                 nullptr);
  } else {
    g_object_set(encoder, "tune", 0x00000004, "speed-preset", 1,
                 "key-int-max", static_cast<guint>(kPreviewIdrInterval),
                 "bitrate", static_cast<guint>(preview_bitrate / 1000), "bframes", 0, nullptr);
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
               (hardware_encoder ? "NVENC" : "x264 fallback") + ")" +
               (full_resolution ? " at source resolution" : ""));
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
  // Reuse an existing Workflow decoder when available. A new h264parse on the
  // encoded tee cannot bootstrap from delta frames and can wait longer than
  // the Camera node's 20s deadline for SPS/PPS and an IDR. The warm decoded
  // feed can start a bounded-GOP encoder immediately, shared by all viewers.
  // Preview-only H.264 retains passthrough and does not allocate a decoder.
  GstElement* feed_tee = nullptr;
  const bool full_resolution = session.mode == "still";
  if (source.spec.source_kind == "mvs") {
    if (!ensure_preview_transcode(manager, source, full_resolution)) {
      emit_preview_state(session.session_id, "failed", "could not start MVS preview transcode");
      return false;
    }
    feed_tee = source.preview_tee;
  } else if (source.codec == "h264" && source.nvmm_tee) {
    if (!ensure_preview_transcode(manager, source, full_resolution)) {
      emit_preview_state(session.session_id, "failed",
                         "could not start shared H.264 preview transcode");
      return false;
    }
    feed_tee = source.preview_tee;
  } else if (source.codec == "h264") {
    feed_tee = source.tee;
  } else if (source.codec == "h265") {
    if (!ensure_decode(manager, source) || !ensure_preview_transcode(manager, source, full_resolution)) {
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
  // Payload type 96 and no NACK/RTX: the 2026-11-24 attempt (pt 102 + do-nack) left the browser
  // with no picture on 1.9.5x, while the 1.9.47 pair (pt 96, no RTX) rendered.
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

  // No overlay data channel: the overlay stays on the signalling path, exactly as in the 1.9.47
  // pair that rendered. session.overlay_channel stays null and the sender falls back to
  // preview_overlay messages (see the `if (channel)` branch in inference_pose.ipp).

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
  start_preview_stats(session);
  log_line(session.camera_key, "preview session " + session.session_id + " attached");
  return true;
}

void teardown_preview(Manager& manager, PreviewSession& session) {
  stop_preview_stats(session);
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
  if (session.overlay_channel) {
    g_signal_emit_by_name(session.overlay_channel, "close");
    g_object_unref(session.overlay_channel);
    session.overlay_channel = nullptr;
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
