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
  if (branch.gpu_scaling) {
    g_object_set(branch.mux, "compute-hw", kComputeHwGpu, nullptr);  // see compute_hw.ipp
    log_line("", "branch " + branch.deployment_id + " scales on the GPU (GigE source)");
  }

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
                      (model.task == "pose" && model.stage != "primary") ? secondary_output_probe : model_infer_probe,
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

  // Snapshots are kept only where an event can carry one. RTSP: cameras with
  // zones on this branch get the NVMM JPEG ring. GigE: any camera feeding
  // inference keeps host frames instead (frame events on OCR-style Workflows
  // have no zones) — never an extra NVMM consumer, see ensure_host_snapshots.
  const bool has_zones = branch.zones.count(source.spec.source_id) > 0;
  if (source.mvs_appsrc) {
    if ((has_zones || branch.has_inference) && ensure_host_snapshots(source)) {
      branch.snapshot_sources[source.spec.source_id] = &source;
    }
  } else if (has_zones && ensure_snapshot_leg(manager, source)) {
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
  if (!source.snapshot_sink && !source.host_snapshots.load()) return;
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

