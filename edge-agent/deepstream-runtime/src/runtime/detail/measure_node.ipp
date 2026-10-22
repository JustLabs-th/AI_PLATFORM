// --- Image Measure node (ADR 009) ---------------------------------------------
//
// A Measure node pairs one reference model with one fixed operation. It runs
// when that model's frame event is emitted, on the same thread, against the
// GigE host frame with the event's exact PTS (the ring kept for exact-frame
// snapshots, see ensure_host_snapshots), and its result rides on that event as
// payload.measurements["<tool_key>"]. Nothing here opens a camera, touches the
// GPU or blocks ingest: a slow measurement delays only this branch, whose leg
// queue is leaky, and the operation stops at its own time budget.

constexpr int kMeasureLogFirst = 3;

struct MeasureOutcome {
  const BranchMeasure* measure{};
  measure::LineDistanceResult result;
  double frame_width{1};
  double frame_height{1};
};

// parse_branch_measures reads add_branch "measures". A measure that cannot run
// is dropped with a log line rather than failing the whole branch: the rest of
// the Workflow keeps detecting, and the missing key is visible to its logic.
void parse_branch_measures(WorkflowBranch& branch, JsonObject* obj) {
  if (!json_object_has_member(obj, "measures")) return;
  JsonArray* items = json_object_get_array_member(obj, "measures");
  auto number = [](JsonObject* item, const char* key, double fallback) {
    if (!json_object_has_member(item, key)) return fallback;
    JsonNode* node = json_object_get_member(item, key);
    return node && JSON_NODE_HOLDS_VALUE(node) ? json_node_get_double(node) : fallback;
  };
  for (guint i = 0; items && i < json_array_get_length(items); ++i) {
    JsonObject* item = json_array_get_object_element(items, i);
    if (!item) continue;
    BranchMeasure m;
    m.tool_key = json_string_member(item, "tool_key", m.tool_key);
    m.operation = json_string_member(item, "operation", m.operation);
    m.camera_key = json_string_member(item, "camera_key", m.camera_key);
    m.reference_model = json_string_member(item, "reference_model", m.reference_model);
    const std::string reject_prefix = "branch " + branch.deployment_id + " measure '" + m.tool_key + "' ";
    if (m.tool_key.empty() || m.operation != "line_distance" || m.camera_key.empty()) {
      log_line("", reject_prefix + "ignored: needs tool_key, camera_key and operation line_distance");
      continue;
    }
    const BranchModel* reference = nullptr;
    for (const auto& model : branch.models) {
      if (model.tool_key == m.reference_model) reference = &model;
    }
    if (!reference || (reference->stage == "primary" ? reference->task != "detect" : reference->task != "pose")) {
      log_line("", reject_prefix + "ignored: reference model must be the primary detect model or a secondary pose model");
      continue;
    }
    if (json_object_has_member(item, "roi")) {
      JsonArray* roi = json_object_get_array_member(item, "roi");
      double x0 = 1, y0 = 1, x1 = 0, y1 = 0;
      guint points = 0;
      for (guint p = 0; roi && p < json_array_get_length(roi); ++p) {
        JsonArray* pair = json_array_get_array_element(roi, p);
        if (!pair || json_array_get_length(pair) < 2) continue;
        const double x = std::clamp(json_array_get_double_element(pair, 0), 0.0, 1.0);
        const double y = std::clamp(json_array_get_double_element(pair, 1), 0.0, 1.0);
        x0 = std::min(x0, x), y0 = std::min(y0, y), x1 = std::max(x1, x), y1 = std::max(y1, y);
        ++points;
      }
      if (points < 3 || x1 <= x0 || y1 <= y0) {
        log_line("", reject_prefix + "ignored: ROI needs at least three points enclosing an area");
        continue;
      }
      m.roi_x0 = x0, m.roi_y0 = y0, m.roi_x1 = x1, m.roi_y1 = y1;
    }
    measure::LineDistanceParams& p = m.params;
    p.orientation = json_string_member(item, "line_orientation", "horizontal") == "vertical"
                        ? measure::Orientation::Vertical
                        : measure::Orientation::Horizontal;
    p.saturation_max = static_cast<int>(std::clamp(number(item, "saturation_max", 60), 1.0, 255.0));
    p.max_tilt_deg = std::clamp(number(item, "max_tilt_deg", 5), 0.1, 45.0);
    if (json_object_has_member(item, "reference_classes")) {
      JsonArray* classes = json_object_get_array_member(item, "reference_classes");
      for (guint c = 0; classes && c < json_array_get_length(classes); ++c) {
        const char* name = json_array_get_string_element(classes, c);
        if (name && *name) p.classes.emplace_back(name);
      }
    }
    if (json_string_member(item, "center_mode", "row") == "groups") {
      p.center_mode = measure::CenterMode::Groups;
      p.group_count = static_cast<int>(number(item, "group_count", 0));
    }
    const std::string scale = json_string_member(item, "scale_method", "reference_height_mm");
    p.scale = scale == "mm_per_px" ? measure::ScaleMethod::MmPerPx
              : scale == "camera"  ? measure::ScaleMethod::Camera
              : scale == "none"    ? measure::ScaleMethod::None
                                   : measure::ScaleMethod::ReferenceHeight;
    // Absent or non-positive scale inputs mean "not measured yet": the node
    // still reports distance_px, and distance_mm is null.
    p.reference_height_mm = number(item, "reference_height_mm", 0);
    p.mm_per_px = number(item, "mm_per_px", 0);
    p.camera_distance_mm = number(item, "camera_distance_mm", 0);
    p.pixel_size_um = number(item, "pixel_size_um", 0);
    p.focal_length_mm = number(item, "focal_length_mm", 0);
    p.budget_ms = std::clamp(number(item, "budget_ms", 20), 1.0, 200.0);
    m.every_n_frames = static_cast<int>(std::clamp(number(item, "every_n_frames", 1), 1.0, 1000.0));
    log_line(m.camera_key, "branch " + branch.deployment_id + " measure '" + m.tool_key + "' (" +
                               m.operation + ", reference " + m.reference_model + ")");
    branch.measures.push_back(std::move(m));
  }
}

bool branch_measures_reference(const WorkflowBranch& branch, const std::string& model_key,
                               const std::string& camera_key) {
  for (const auto& m : branch.measures) {
    if (m.reference_model == model_key && m.camera_key == camera_key) return true;
  }
  return false;
}

// measure_on_host_frame runs one measure against the GigE host frame with
// exactly this PTS. The ring is shared with snapshots; a missing exact frame
// is reported as such, never substituted with a neighbouring one, because the
// boxes would then describe a different frame.
measure::LineDistanceResult measure_on_host_frame(CameraSource* source, GstClockTime pts,
                                                  const BranchMeasure& m,
                                                  const std::vector<measure::Box>& normalized,
                                                  double& frame_width, double& frame_height) {
  measure::LineDistanceResult failed;
  failed.object_count = static_cast<int>(normalized.size());
  if (!source || !source->mvs_appsrc) {
    failed.reason = "unsupported_source";  // RTSP/NVMM cameras: ADR 009 phase 6
    return failed;
  }
  GstBuffer* buffer = nullptr;
  GstCaps* caps = nullptr;
  {
    std::lock_guard<std::mutex> lock(source->host_frames_mutex);
    if (source->host_snapshots.load() && source->host_frame_caps) {
      for (const auto& [frame_pts, frame] : source->host_frames) {
        if (frame_pts == pts) {
          buffer = gst_buffer_ref(frame);
          caps = gst_caps_ref(source->host_frame_caps);
          break;
        }
      }
    }
  }
  if (!buffer) {
    failed.reason = "no_frame";
    return failed;
  }
  GstVideoInfo info;
  GstMapInfo map;
  const bool described = gst_video_info_from_caps(&info, caps);
  const GstVideoFormat format = described ? GST_VIDEO_INFO_FORMAT(&info) : GST_VIDEO_FORMAT_UNKNOWN;
  const int channels = format == GST_VIDEO_FORMAT_BGR ? 3
                       : (format == GST_VIDEO_FORMAT_BGRx || format == GST_VIDEO_FORMAT_BGRA) ? 4
                                                                                              : 0;
  measure::LineDistanceResult result = failed;
  if (channels == 0) {
    result.reason = "unsupported_format";
  } else if (!gst_buffer_map(buffer, &map, GST_MAP_READ)) {
    result.reason = "no_frame";
  } else {
    const int width = GST_VIDEO_INFO_WIDTH(&info);
    const int height = GST_VIDEO_INFO_HEIGHT(&info);
    const int stride = GST_VIDEO_INFO_PLANE_STRIDE(&info, 0);
    if (width <= 0 || height <= 0 || map.size < static_cast<gsize>(stride) * height) {
      result.reason = "no_frame";  // caps changed under a buffer from the previous size
    } else {
      frame_width = width;
      frame_height = height;
      std::vector<measure::Box> boxes;
      boxes.reserve(normalized.size());
      for (const auto& box : normalized) {
        boxes.push_back(measure::Box{box.x * width, box.y * height, box.w * width, box.h * height, box.class_name});
      }
      const measure::Rect roi{static_cast<int>(std::floor(m.roi_x0 * width)),
                              static_cast<int>(std::floor(m.roi_y0 * height)),
                              static_cast<int>(std::ceil(m.roi_x1 * width)),
                              static_cast<int>(std::ceil(m.roi_y1 * height))};
      const measure::FrameView view{map.data, width, height, stride, channels};
      try {
        result = measure::line_distance(view, roi, boxes, m.params);
      } catch (...) {
        result = failed;
        result.reason = "error";
      }
    }
    gst_buffer_unmap(buffer, &map);
  }
  gst_buffer_unref(buffer);
  gst_caps_unref(caps);
  return result;
}

// evaluate_measures runs every measure of this branch that references
// model_key on this camera. Measures skipped by every_n_frames produce no
// outcome, so their key is absent from that event's measurements.
std::vector<MeasureOutcome> evaluate_measures(WorkflowBranch& branch, const std::string& model_key,
                                              int source_id, const std::string& camera_key,
                                              GstClockTime pts,
                                              const std::vector<measure::Box>& normalized) {
  std::vector<MeasureOutcome> outcomes;
  CameraSource* source = nullptr;
  auto snapshot = branch.snapshot_sources.find(source_id);
  if (snapshot != branch.snapshot_sources.end()) source = snapshot->second;
  for (auto& m : branch.measures) {
    if (m.reference_model != model_key || m.camera_key != camera_key) continue;
    const gint64 seen = m.opportunities[source_id]++;
    if (seen % m.every_n_frames != 0) continue;
    MeasureOutcome outcome;
    outcome.measure = &m;
    outcome.result = measure_on_host_frame(source, pts, m, normalized, outcome.frame_width, outcome.frame_height);
    const auto& r = outcome.result;
    if (m.logged < kMeasureLogFirst || (r.reason == "budget" && m.logged < kMeasureLogFirst + 20)) {
      ++m.logged;
      char elapsed[32];
      std::snprintf(elapsed, sizeof(elapsed), "%.2f", r.elapsed_ms);
      log_line(camera_key, "measure '" + m.tool_key + "' " +
                               (r.found ? std::string("found") : "found=false reason=" + r.reason) +
                               " in " + elapsed + " ms (" + std::to_string(r.object_count) + " objects)");
    }
    outcomes.push_back(std::move(outcome));
  }
  return outcomes;
}

void add_optional_number(JsonBuilder* b, const char* name, bool present, double value) {
  json_builder_set_member_name(b, name);
  if (present && std::isfinite(value)) {
    json_builder_add_double_value(b, value);
  } else {
    json_builder_add_null_value(b);
  }
}

// add_measurements_json writes "measurements": {"<tool_key>": {...}} into the
// payload object being built. Coordinates are normalized 0-1 like bbox.
void add_measurements_json(JsonBuilder* b, const std::vector<MeasureOutcome>& outcomes) {
  json_builder_set_member_name(b, "measurements");
  json_builder_begin_object(b);
  for (const auto& outcome : outcomes) {
    const auto& r = outcome.result;
    const double w = std::max(1.0, outcome.frame_width), h = std::max(1.0, outcome.frame_height);
    json_builder_set_member_name(b, outcome.measure->tool_key.c_str());
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "op");
    json_builder_add_string_value(b, outcome.measure->operation.c_str());
    json_builder_set_member_name(b, "found");
    json_builder_add_boolean_value(b, r.found);
    if (!r.found) {
      json_builder_set_member_name(b, "reason");
      json_builder_add_string_value(b, r.reason.c_str());
    }
    add_optional_number(b, "distance_mm", r.found && r.distance_mm.has_value(), r.distance_mm.value_or(0));
    add_optional_number(b, "distance_px", r.found, r.distance_px);
    add_optional_number(b, "line_x", r.found, r.line_x / w);
    add_optional_number(b, "line_y", r.found, r.line_y / h);
    add_optional_number(b, "line_angle_deg", r.found, r.angle_deg);
    add_optional_number(b, "reference_x", r.found, r.ref_x / w);
    add_optional_number(b, "reference_y", r.found, r.ref_y / h);
    json_builder_set_member_name(b, "object_count");
    json_builder_add_int_value(b, r.object_count);
    add_optional_number(b, "confidence", r.found, r.confidence);
    json_builder_set_member_name(b, "elapsed_ms");
    json_builder_add_double_value(b, r.elapsed_ms);
    if (outcome.measure->params.center_mode == measure::CenterMode::Groups) {
      json_builder_set_member_name(b, "groups");
      if (!r.found) {
        json_builder_add_null_value(b);
      } else {
        json_builder_begin_array(b);
        for (const auto& group : r.groups) {
          json_builder_begin_object(b);
          json_builder_set_member_name(b, "index");
          json_builder_add_int_value(b, group.index);
          add_optional_number(b, "distance_mm", group.distance_mm.has_value(), group.distance_mm.value_or(0));
          add_optional_number(b, "distance_px", true, group.distance_px);
          add_optional_number(b, "reference_x", true, group.ref_x / w);
          add_optional_number(b, "reference_y", true, group.ref_y / h);
          json_builder_set_member_name(b, "object_count");
          json_builder_add_int_value(b, group.object_count);
          json_builder_end_object(b);
        }
        json_builder_end_array(b);
      }
    }
    json_builder_end_object(b);
  }
  json_builder_end_object(b);
}

// measure_payload_sample writes one found and one failed outcome through
// add_measurements_json, so `--measure-payload-sample` shows the real encoder's
// bytes for the Agent's round-trip test (rule.md: real bytes, not a fixture).
std::string measure_payload_sample() {
  BranchMeasure grouped;
  grouped.tool_key = "measure-1";
  grouped.params.center_mode = measure::CenterMode::Groups;
  BranchMeasure plain;
  plain.tool_key = "measure-2";
  std::vector<MeasureOutcome> outcomes(2);
  outcomes[0].measure = &grouped;
  outcomes[0].frame_width = 1600;
  outcomes[0].frame_height = 1120;
  outcomes[0].result.found = true;
  outcomes[0].result.distance_px = 46;
  outcomes[0].result.distance_mm = 7.5;
  outcomes[0].result.line_x = 800;
  outcomes[0].result.line_y = 560;
  outcomes[0].result.ref_x = 800;
  outcomes[0].result.ref_y = 514;
  outcomes[0].result.object_count = 9;
  outcomes[0].result.confidence = 1;
  outcomes[0].result.groups.push_back(measure::GroupResult{0, 46, 7.5, 556, 514, 3});
  outcomes[1].measure = &plain;
  outcomes[1].result.reason = "no_line";
  outcomes[1].result.object_count = 4;
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  add_measurements_json(b, outcomes);
  json_builder_end_object(b);
  JsonNode* root = json_builder_get_root(b);
  JsonGenerator* generator = json_generator_new();
  json_generator_set_root(generator, root);
  gchar* text = json_generator_to_data(generator, nullptr);
  std::string out(text);
  g_free(text);
  g_object_unref(generator);
  json_node_unref(root);
  g_object_unref(b);
  return out;
}
