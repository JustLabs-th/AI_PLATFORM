// Drops a viewer's overlay subscription and the ref it holds on its data channel.
void erase_overlay_subscription(Manager& manager, const std::string& session_id) {
  std::lock_guard<std::mutex> lock(manager.preview_mutex);
  auto it = manager.overlay_subscriptions.find(session_id);
  if (it == manager.overlay_subscriptions.end()) return;
  if (it->second.channel) g_object_unref(it->second.channel);
  manager.overlay_subscriptions.erase(it);
}

// A new ref on the session's overlay data channel, or null. Main loop only.
GObject* overlay_channel_ref(const Manager& manager, const std::string& session_id) {
  auto it = manager.previews.find(session_id);
  if (it == manager.previews.end() || !it->second->overlay_channel) return nullptr;
  return G_OBJECT(g_object_ref(it->second->overlay_channel));
}

void handle_remove_camera(Manager& manager, JsonObject* obj) {
  if (!json_object_has_member(obj, "camera_key")) return;
  const std::string camera_key = json_string_member(obj, "camera_key");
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
    erase_overlay_subscription(manager, session_id);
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
  if (it == manager.previews.end()) {
    log_line("", "stop_preview for unknown session " + session_id + " (" + reason + ")");
    return;
  }
  log_line(it->second->camera_key, "stop_preview session " + session_id + " (" + reason + ")");
  const std::string camera_key = it->second->camera_key;
  teardown_preview(manager, *it->second);
  manager.previews.erase(it);
  erase_overlay_subscription(manager, session_id);
  emit_preview_state(session_id, "closed", reason);

  // The last viewer of a transcoded camera should hand back its encoder and — if no
  // Workflow needs it either — its decoder, rather than transcoding into a tee
  // nobody reads.
  auto source = manager.sources.find(camera_key);
  if (source != manager.sources.end() && !camera_has_previews(manager, camera_key)) {
    teardown_preview_transcode(manager, *source->second);
    release_decode_if_idle(manager, *source->second);
  }
}

void handle_start_preview(Manager& manager, JsonObject* obj) {
  const std::string session_id = json_string_member(obj, "session_id");
  const std::string camera_key = json_string_member(obj, "camera_key");
  const std::string preview_mode = json_string_member(obj, "preview_mode", "raw");
  const std::string deployment_id = json_string_member(obj, "deployment_id");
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
  const std::string source_kind = json_string_member(obj, "source_kind");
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
        manager.overlay_subscriptions[session_id] =
            OverlaySubscription{camera_key, deployment_id, 0, overlay_channel_ref(manager, session_id)};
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
  if (preview_mode != "raw" && preview_mode != "ai" && preview_mode != "still") {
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
    manager.overlay_subscriptions[session_id] =
        OverlaySubscription{camera_key, deployment_id, 0, overlay_channel_ref(manager, session_id)};
  }
}

void handle_preview_answer(Manager& manager, JsonObject* obj) {
  const std::string session_id = json_string_member(obj, "session_id");
  const std::string sdp_text = json_string_member(obj, "sdp");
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
  const std::string session_id = json_string_member(obj, "session_id");
  auto it = manager.previews.find(session_id);
  if (it == manager.previews.end() || !it->second->webrtc) return;
  const std::string candidate = json_string_member(obj, "candidate");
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
  stop_preview_session(manager, json_string_member(obj, "session_id"), "stopped");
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

