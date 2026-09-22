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

