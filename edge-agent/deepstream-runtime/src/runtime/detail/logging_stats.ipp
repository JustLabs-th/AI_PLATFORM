// json_object_get_string_member() returns NULL — with only a g_warning, no
// exception — when the member is absent or not JSON string-typed (e.g. a
// caller sends {"request_id":1} instead of {"request_id":"1"}). Every direct
// `std::string(json_object_get_string_member(...))` on the control channel is
// therefore reachable by a malformed line and constructing std::string from
// that NULL throws std::logic_error, which is uncaught and takes down the
// whole ingest manager — every camera and Workflow branch, not just the
// offending request. Route every string field read off an operator-controlled
// JSON object through this guard instead.
std::string json_string_member(JsonObject* obj, const char* key, const std::string& fallback = "") {
  if (!obj || !json_object_has_member(obj, key)) return fallback;
  JsonNode* node = json_object_get_member(obj, key);
  if (!node || !JSON_NODE_HOLDS_VALUE(node) || json_node_get_value_type(node) != G_TYPE_STRING) {
    return fallback;
  }
  const gchar* value = json_object_get_string_member(obj, key);
  return value ? std::string(value) : fallback;
}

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

