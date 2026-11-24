void handle_add_camera(Manager& manager, JsonObject* obj) {
  CameraSpec spec;
  spec.camera_key = json_string_member(obj, "camera_key", spec.camera_key);
  spec.uri = json_string_member(obj, "uri", spec.uri);
  spec.source_kind = json_string_member(obj, "source_kind", spec.source_kind);
  if (spec.source_kind == "gige_mvs") spec.source_kind = "mvs";
  spec.serial_number = json_string_member(obj, "serial_number", spec.serial_number);
  spec.device_ip = json_string_member(obj, "device_ip", spec.device_ip);
  spec.pixel_format = json_string_member(obj, "pixel_format", spec.pixel_format);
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
  evidence_dir = json_string_member(obj, "evidence_dir", evidence_dir);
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
  const std::string deployment_id = json_string_member(obj, "deployment_id");
  const bool replacing = manager.branches.count(deployment_id) > 0;
  // Build under a temporary map key. The old branch remains live until this
  // candidate has its complete inference chain and camera legs. std::map node
  // extraction below preserves the WorkflowBranch address, which is required
  // because GStreamer probes retain pointers into this object.
  const std::string candidate_key = deployment_id + "-candidate-" +
                                    std::to_string(++manager.bin_seq);
  WorkflowBranch& branch = manager.branches[candidate_key];
  branch.deployment_id = deployment_id;
  branch.branch_token = json_string_member(obj, "branch_token", branch.branch_token);
  branch.runtime_id = candidate_key;

  auto parse_inference = [](JsonObject* inf, BranchInference& cfg) {
    cfg.config_path = json_string_member(inf, "config_path", cfg.config_path);
    cfg.engine_path = json_string_member(inf, "engine_path", cfg.engine_path);
    cfg.parser_lib = json_string_member(inf, "parser_lib", cfg.parser_lib);
    if (json_object_has_member(inf, "confidence")) cfg.confidence = json_object_get_double_member(inf, "confidence");
    if (json_object_has_member(inf, "iou")) cfg.iou = json_object_get_double_member(inf, "iou");
    if (json_object_has_member(inf, "max_objects")) cfg.max_objects = static_cast<int>(json_object_get_int_member(inf, "max_objects"));
    if (json_object_has_member(inf, "num_classes")) cfg.num_classes = static_cast<int>(json_object_get_int_member(inf, "num_classes"));
    if (json_object_has_member(inf, "interval")) {
      cfg.interval = std::clamp(static_cast<int>(json_object_get_int_member(inf, "interval")), 0, 29);
    }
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
      model.tool_key = json_string_member(item, "tool_key", model.tool_key);
      model.task = json_string_member(item, "task", model.task);
      model.stage = json_string_member(item, "stage", model.stage);
      model.operate_on = json_string_member(item, "operate_on", model.operate_on);
      model.trigger_model = json_string_member(item, "trigger_model", model.trigger_model);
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
    cfg.ll_lib = json_string_member(trk, "ll_lib", cfg.ll_lib);
    cfg.ll_config = json_string_member(trk, "ll_config", cfg.ll_config);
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
    branch.class_name = json_string_member(zc, "class_name", branch.class_name);
  }
  if (json_object_has_member(obj, "sources")) {
    JsonArray* sources = json_object_get_array_member(obj, "sources");
    for (guint i = 0; i < json_array_get_length(sources); ++i) {
      JsonObject* src = json_array_get_object_element(sources, i);
      if (!json_object_has_member(src, "source_id") || !json_object_has_member(src, "camera_key")) continue;
      const int source_id = static_cast<int>(json_object_get_int_member(src, "source_id"));
      branch.camera_keys[source_id] = json_string_member(src, "camera_key");
      if (!json_object_has_member(src, "zones")) continue;
      JsonArray* zones = json_object_get_array_member(src, "zones");
      std::vector<Zone> parsed;
      for (guint z = 0; z < json_array_get_length(zones); ++z) {
        JsonObject* zone_json = json_array_get_object_element(zones, z);
        Zone zone;
        zone.id = json_string_member(zone_json, "id", zone.id);
        zone.name = json_string_member(zone_json, "name", zone.name);
        zone.trigger_mode = json_string_member(zone_json, "trigger_mode", zone.trigger_mode);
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
  // After models: a measure is kept only when its reference model exists.
  parse_branch_measures(branch, obj);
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
  branch.gpu_scaling = branch_needs_gpu_scaling(manager, cameras);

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
  remove_branch_by_id(manager, json_string_member(obj, "deployment_id"));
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
  const std::string deployment_id = json_string_member(obj, "deployment_id");
  const std::string tool_key = json_string_member(obj, "tool_key");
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

