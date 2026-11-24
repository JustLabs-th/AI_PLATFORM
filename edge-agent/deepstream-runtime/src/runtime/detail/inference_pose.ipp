std::string write_infer_config(const WorkflowBranch& branch, BranchModel& model, int batch_size) {
  const std::string path = "/tmp/ai-edge-infer-" + branch.runtime_id + "-" +
                           std::to_string(model.gie_id) + ".ini";
  std::ofstream out(path, std::ios::trunc);
  if (!out) return "";
  std::string parser = model.inference.parser_lib;
  if (parser.empty()) {
    const char* env = std::getenv("DEEPSTREAM_YOLO_PARSER_LIBRARY");
    parser = (env && *env) ? env : "/usr/local/lib/libai_yolo_parser.so";
  }
  out << "[property]\n"
      << "gpu-id=0\n"
      << "model-engine-file=" << model.inference.engine_path << "\n"
      << "batch-size=" << batch_size << "\n"
      << "network-mode=2\n"
      << "gie-unique-id=" << model.gie_id << "\n"
      // Ultralytics models are trained/exported for RGB values in [0,1].
      // Without this factor nvinfer feeds [0,255], saturating YOLO26 scores to
      // 1.0 and turning almost every one of its 300 candidates into an object.
      << "net-scale-factor=0.00392156862745098\n"
      << "maintain-aspect-ratio=1\nsymmetric-padding=1\n";
  if (branch.gpu_scaling) out << "scaling-compute-hw=1\n";  // see compute_hw.ipp
  // Run inference on 1 of every (interval + 1) batches; the others pass through untouched.
  if (model.inference.interval > 0) out << "interval=" << model.inference.interval << "\n";
  if (model.task == "pose") {
    // Phase 2 parses the raw pose tensor metadata. process-mode=1 is full
    // frame; this must never crop pose input to the pallet detection.
    out << "network-type=100\nprocess-mode=1\noutput-tensor-meta=1\n";
  } else {
	const std::string labels_path = "/tmp/ai-edge-labels-" + branch.runtime_id + "-" +
	                                std::to_string(model.gie_id) + ".txt";
	if (!model.inference.class_names.empty()) {
	  std::ofstream labels(labels_path, std::ios::trunc);
	  for (const auto& name : model.inference.class_names) labels << name << "\n";
	  if (!labels) return "";
	  out << "labelfile-path=" << labels_path << "\n";
	}
    out << "num-detected-classes=" << model.inference.num_classes << "\n"
        << "network-type=0\ncluster-mode=2\n"
        << "custom-lib-path=" << parser << "\n"
        << "parse-bbox-func-name=NvDsInferParseYolo\n"
        << "[class-attrs-all]\n"
        << "pre-cluster-threshold=" << model.inference.confidence << "\n"
        << "nms-iou-threshold=" << model.inference.iou << "\n"
        << "topk=" << model.inference.max_objects << "\n";
  }
  return out ? path : std::string();
}

GstPadProbeReturn model_infer_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  if (GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) {
    __atomic_add_fetch(&static_cast<BranchModel*>(user_data)->inferred_buffers, 1, __ATOMIC_RELAXED);
  }
  return GST_PAD_PROBE_OK;
}

struct PoseKeypoint {
  float x{};
  float y{};
  float confidence{};
};

struct PosePerson {
  float left{};
  float top{};
  float width{};
  float height{};
  float confidence{};
  std::vector<PoseKeypoint> keypoints;
};

float pose_value(const float* data, bool features_first, int feature, int candidate,
                 int feature_count, int candidate_count) {
  return features_first ? data[feature * candidate_count + candidate]
                        : data[candidate * feature_count + feature];
}

float pose_iou(const PosePerson& a, const PosePerson& b) {
  const float left = std::max(a.left, b.left);
  const float top = std::max(a.top, b.top);
  const float right = std::min(a.left + a.width, b.left + b.width);
  const float bottom = std::min(a.top + a.height, b.top + b.height);
  const float intersection = std::max(0.0F, right - left) * std::max(0.0F, bottom - top);
  const float total = a.width * a.height + b.width * b.height - intersection;
  return total > 0.0F ? intersection / total : 0.0F;
}

std::vector<PosePerson> parse_pose_tensor(const NvDsInferLayerInfo& layer, int batch_index,
                                          float confidence, float nms_iou, int max_people) {
  std::vector<PosePerson> candidates;
  if (!layer.buffer || layer.inferDims.numDims < 2) return candidates;
  const int a = layer.inferDims.d[layer.inferDims.numDims - 2];
  const int b = layer.inferDims.d[layer.inferDims.numDims - 1];
  const bool raw_features_first = a >= 8 && a <= 512 && (a - 5) % 3 == 0;
  // A raw [features,candidates] tensor can coincidentally have a candidate
  // count that also looks like an end-to-end feature count (for example the
  // 12-candidate self-test). Once the first dimension is a valid raw feature
  // layout, it must win; otherwise the keypoint offset shifts from 5 to 6.
  const bool end_to_end = !raw_features_first && b >= 9 && b <= 512 && (b - 6) % 3 == 0;
  if (!raw_features_first && !end_to_end) return candidates;
  const bool features_first = raw_features_first;
  const int feature_count = features_first ? a : b;
  const int candidate_count = features_first ? b : a;
  const int keypoint_offset = end_to_end ? 6 : 5;
  const int keypoint_count = (feature_count - keypoint_offset) / 3;
  if (keypoint_count <= 0 || candidate_count <= 0) return candidates;
  const size_t sample_values = static_cast<size_t>(feature_count) * candidate_count;
  const auto* data = static_cast<const float*>(layer.buffer) + sample_values * std::max(0, batch_index);
  for (int candidate = 0; candidate < candidate_count; ++candidate) {
    const float score = pose_value(data, features_first, end_to_end ? 4 : 4, candidate,
                                   feature_count, candidate_count);
    if (!std::isfinite(score) || score < confidence) continue;
    PosePerson person;
    person.confidence = score;
    if (end_to_end) {
      const float x1 = pose_value(data, false, 0, candidate, feature_count, candidate_count);
      const float y1 = pose_value(data, false, 1, candidate, feature_count, candidate_count);
      const float x2 = pose_value(data, false, 2, candidate, feature_count, candidate_count);
      const float y2 = pose_value(data, false, 3, candidate, feature_count, candidate_count);
      person.left = x1;
      person.top = y1;
      person.width = x2 - x1;
      person.height = y2 - y1;
    } else {
      const float cx = pose_value(data, true, 0, candidate, feature_count, candidate_count);
      const float cy = pose_value(data, true, 1, candidate, feature_count, candidate_count);
      person.width = pose_value(data, true, 2, candidate, feature_count, candidate_count);
      person.height = pose_value(data, true, 3, candidate, feature_count, candidate_count);
      person.left = cx - person.width * 0.5F;
      person.top = cy - person.height * 0.5F;
    }
    if (person.width <= 0 || person.height <= 0) continue;
    person.keypoints.reserve(keypoint_count);
    for (int k = 0; k < keypoint_count; ++k) {
      const int offset = keypoint_offset + k * 3;
      person.keypoints.push_back(PoseKeypoint{
          pose_value(data, features_first, offset, candidate, feature_count, candidate_count),
          pose_value(data, features_first, offset + 1, candidate, feature_count, candidate_count),
          pose_value(data, features_first, offset + 2, candidate, feature_count, candidate_count)});
    }
    candidates.push_back(std::move(person));
  }
  std::sort(candidates.begin(), candidates.end(), [](const PosePerson& a, const PosePerson& b) {
    return a.confidence > b.confidence;
  });
  std::vector<PosePerson> selected;
  for (auto& candidate : candidates) {
    bool suppressed = false;
    for (const auto& kept : selected) {
      if (pose_iou(candidate, kept) > nms_iou) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) selected.push_back(std::move(candidate));
    if (static_cast<int>(selected.size()) >= std::max(1, max_people)) break;
  }
  return selected;
}

bool model_trigger_matches(const BranchModel& model, const NvDsObjectMeta* object) {
  if (!object) return false;
  if (model.trigger_classes.empty()) return true;
  std::string label = object->obj_label;
  if (label.empty()) label = model.primary_class_name;
  return std::find(model.trigger_classes.begin(), model.trigger_classes.end(), label) !=
         model.trigger_classes.end();
}

// Secondary inference receives the same decoded full frame as primary. It is
// admitted only while a primary detection keeps the activation window alive;
// dropping here avoids invoking TensorRT at all while inactive.
GstPadProbeReturn secondary_gate_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto& model = *static_cast<BranchModel*>(user_data);
  if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER)) return GST_PAD_PROBE_OK;
  __atomic_add_fetch(&model.candidate_buffers, 1, __ATOMIC_RELAXED);
  GstBuffer* buffer = GST_PAD_PROBE_INFO_BUFFER(info);
  NvDsBatchMeta* batch = gst_buffer_get_nvds_batch_meta(buffer);
  bool triggered = false;
  if (batch) {
    for (NvDsMetaList* frames = batch->frame_meta_list; frames && !triggered; frames = frames->next) {
      auto* frame = static_cast<NvDsFrameMeta*>(frames->data);
      for (NvDsMetaList* objects = frame->obj_meta_list; objects; objects = objects->next) {
        if (model_trigger_matches(model, static_cast<NvDsObjectMeta*>(objects->data))) {
          triggered = true;
          break;
        }
      }
    }
  }
  const gint64 now = g_get_monotonic_time();
  if (triggered) {
    model.active_until_us = now + static_cast<gint64>(std::max(1, model.activation_ms)) * 1000;
  }
  return now <= model.active_until_us ? GST_PAD_PROBE_OK : GST_PAD_PROBE_DROP;
}

// emit_zone_event writes one detection line. The payload is byte-identical in
// shape to the v1 runtime's so ai-service ingestion and every Python tool see
// exactly what they saw before; the envelope gains only `type` (to separate
// events from status on the shared stdout) and `deployment_id` (v1 had one
// process per deployment, so stdout alone identified the Workflow — here one
// process serves them all).
void emit_zone_event(const WorkflowBranch& branch, int source_id, const std::string& camera_key,
                     const Zone& zone, const NvDsObjectMeta* object,
                     double frame_width, double frame_height,
                     const std::string& snapshot_path, const char* transition) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "event");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source_id);
  // Sits OUTSIDE payload: the payload is the v1 detection contract that
  // reaches ai-service and user Python verbatim, and a local filesystem path
  // is neither meaningful nor safe to publish there. It is transport between
  // this process and the Agent only.
  if (!snapshot_path.empty()) {
    json_builder_set_member_name(b, "snapshot_path");
    json_builder_add_string_value(b, snapshot_path.c_str());
  }
  json_builder_set_member_name(b, "payload");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, camera_key.c_str());
  json_builder_set_member_name(b, "track_id");
  json_builder_add_int_value(b, static_cast<gint64>(object->object_id));
  json_builder_set_member_name(b, "class_id");
  json_builder_add_int_value(b, object->class_id);
  json_builder_set_member_name(b, "class_name");
  json_builder_add_string_value(b, object->obj_label[0] ? object->obj_label : branch.class_name.c_str());
  json_builder_set_member_name(b, "confidence");
  json_builder_add_double_value(b, object->confidence);
  json_builder_set_member_name(b, "zone_id");
  json_builder_add_string_value(b, zone.id.c_str());
  json_builder_set_member_name(b, "zone_name");
  json_builder_add_string_value(b, zone.name.c_str());
  json_builder_set_member_name(b, "inside");
  json_builder_add_boolean_value(b, std::string(transition) == "entered");
  json_builder_set_member_name(b, "transition");
  json_builder_add_string_value(b, transition);
  json_builder_set_member_name(b, "bbox");
  json_builder_begin_array(b);
  json_builder_add_double_value(b, object->rect_params.left / frame_width);
  json_builder_add_double_value(b, object->rect_params.top / frame_height);
  json_builder_add_double_value(b, object->rect_params.width / frame_width);
  json_builder_add_double_value(b, object->rect_params.height / frame_height);
  json_builder_end_array(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  emit_json(b);
}

// emit_zone_exit_for_lost_track writes an "exited" line for a track that was
// confirmed inside a zone and then vanished — occlusion, left the frame, or the
// tracker dropped its id — so it never crossed the boundary and never produced
// a normal exit. Without it, downstream occupancy logic that pairs entered and
// exited by track_id never releases that slot, so an NG threshold latches and
// never clears. The object is already gone, so bbox and class are unknown and
// zeroed; track_id + zone + camera are what the occupancy pairing needs. Shape
// is otherwise identical to emit_zone_event's "exited" output.
void emit_zone_exit_for_lost_track(const WorkflowBranch& branch, int source_id,
                                   const std::string& camera_key, const Zone& zone,
                                   guint64 track_id) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "event");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source_id);
  json_builder_set_member_name(b, "payload");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, camera_key.c_str());
  json_builder_set_member_name(b, "track_id");
  json_builder_add_int_value(b, static_cast<gint64>(track_id));
  json_builder_set_member_name(b, "class_id");
  json_builder_add_int_value(b, -1);
  json_builder_set_member_name(b, "class_name");
  json_builder_add_string_value(b, branch.class_name.c_str());
  json_builder_set_member_name(b, "confidence");
  json_builder_add_double_value(b, 0.0);
  json_builder_set_member_name(b, "zone_id");
  json_builder_add_string_value(b, zone.id.c_str());
  json_builder_set_member_name(b, "zone_name");
  json_builder_add_string_value(b, zone.name.c_str());
  json_builder_set_member_name(b, "inside");
  json_builder_add_boolean_value(b, FALSE);
  json_builder_set_member_name(b, "transition");
  json_builder_add_string_value(b, "exited");
  json_builder_set_member_name(b, "bbox");
  json_builder_begin_array(b);
  json_builder_add_double_value(b, 0.0);
  json_builder_add_double_value(b, 0.0);
  json_builder_add_double_value(b, 0.0);
  json_builder_add_double_value(b, 0.0);
  json_builder_end_array(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  emit_json(b);
}

constexpr gint64 kPrimaryEmptyAfterUs = 1000000;

// A pose model in the primary slot runs on every frame like a detect primary.
// Defined after emit_pose_metadata, which it reuses.
void emit_primary_pose_metadata(WorkflowBranch& branch, const NvDsFrameMeta* frame);

void emit_primary_metadata(WorkflowBranch& branch, const NvDsFrameMeta* frame) {
  if (!frame || branch.models.empty()) return;
  const BranchModel& primary = branch.models.front();
  if (primary.task == "pose") {
    emit_primary_pose_metadata(branch, frame);
    return;
  }
  if (primary.task != "detect") return;
  const int source_id = static_cast<int>(frame->source_id);
  auto camera = branch.camera_keys.find(source_id);
  if (camera == branch.camera_keys.end()) return;

  bool has_objects = false;
  for (NvDsMetaList* items = frame->obj_meta_list; items; items = items->next) {
    auto* object = static_cast<NvDsObjectMeta*>(items->data);
    if (object && static_cast<int>(object->unique_component_id) == primary.gie_id) {
      has_objects = true;
      break;
    }
  }
  const gint64 now = g_get_monotonic_time();
  if (has_objects) {
    branch.last_primary_object_seen_us[source_id] = now;
    branch.primary_empty_reported[source_id] = false;
  } else {
    // Logic that mirrors what it sees to an external system (PLC/IoT) must
    // learn that the scene is empty, or the last value stays latched - also
    // after an Agent restart, when nothing was seen yet. Send one empty event
    // once nothing has been detected for a second (a single missed frame is
    // not "empty"), then stay quiet until something is detected again.
    if (branch.primary_empty_reported[source_id]) return;
    auto seen = branch.last_primary_object_seen_us.find(source_id);
    if (seen == branch.last_primary_object_seen_us.end()) {
      branch.last_primary_object_seen_us[source_id] = now;
      return;
    }
    if (now - seen->second < kPrimaryEmptyAfterUs) return;
    branch.primary_empty_reported[source_id] = true;
  }
  if (has_objects && now - branch.last_primary_metadata_emit_us[source_id] < 200000) return;
  branch.last_primary_metadata_emit_us[source_id] = now;

  // Same exact-frame handoff as zone events, where this camera has a ring.
  std::string snapshot_path;
  auto snapshot_source = branch.snapshot_sources.find(source_id);
  if (snapshot_source != branch.snapshot_sources.end() && snapshot_source->second) {
    snapshot_path = write_snapshot_for_pts(*snapshot_source->second, frame->buf_pts);
  }

  // Image Measure nodes referencing the primary model run on this same frame.
  const bool has_measures = branch_measures_reference(branch, primary.tool_key, camera->second);
  std::vector<MeasureOutcome> measurements;
  if (has_measures) {
    std::vector<measure::Box> boxes;
    for (NvDsMetaList* items = frame->obj_meta_list; items; items = items->next) {
      auto* object = static_cast<NvDsObjectMeta*>(items->data);
      if (!object || static_cast<int>(object->unique_component_id) != primary.gie_id) continue;
      boxes.push_back(measure::Box{object->rect_params.left / std::max(1, branch.mux_width),
                                   object->rect_params.top / std::max(1, branch.mux_height),
                                   object->rect_params.width / std::max(1, branch.mux_width),
                                   object->rect_params.height / std::max(1, branch.mux_height),
                                   object->obj_label[0] ? object->obj_label : branch.class_name});
    }
    measurements = evaluate_measures(branch, primary.tool_key, source_id, camera->second, frame->buf_pts, boxes);
  }

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "event");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source_id);
  if (!snapshot_path.empty()) {
    json_builder_set_member_name(b, "snapshot_path");
    json_builder_add_string_value(b, snapshot_path.c_str());
  }
  json_builder_set_member_name(b, "payload");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, camera->second.c_str());
  json_builder_set_member_name(b, "frame_num");
  json_builder_add_int_value(b, frame->frame_num);
  json_builder_set_member_name(b, "frame_pts_ns");
  json_builder_add_int_value(b, static_cast<gint64>(frame->buf_pts));
  // Present (possibly empty, on a frame every_n_frames skipped) exactly when
  // this camera has a Measure node on this model.
  if (has_measures) add_measurements_json(b, measurements);
  json_builder_set_member_name(b, "models");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, primary.tool_key.c_str());
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "task");
  json_builder_add_string_value(b, "detect");
  json_builder_set_member_name(b, "objects");
  json_builder_begin_array(b);
  for (NvDsMetaList* items = frame->obj_meta_list; items; items = items->next) {
    auto* object = static_cast<NvDsObjectMeta*>(items->data);
    if (!object || static_cast<int>(object->unique_component_id) != primary.gie_id) continue;
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "track_id");
    json_builder_add_int_value(b, static_cast<gint64>(object->object_id));
    json_builder_set_member_name(b, "class_id");
    json_builder_add_int_value(b, object->class_id);
    json_builder_set_member_name(b, "class_name");
    json_builder_add_string_value(b, object->obj_label[0] ? object->obj_label : branch.class_name.c_str());
    json_builder_set_member_name(b, "confidence");
    json_builder_add_double_value(b, object->confidence);
    json_builder_set_member_name(b, "bbox");
    json_builder_begin_array(b);
    json_builder_add_double_value(b, object->rect_params.left / std::max(1, branch.mux_width));
    json_builder_add_double_value(b, object->rect_params.top / std::max(1, branch.mux_height));
    json_builder_add_double_value(b, object->rect_params.width / std::max(1, branch.mux_width));
    json_builder_add_double_value(b, object->rect_params.height / std::max(1, branch.mux_height));
    json_builder_end_array(b);
    json_builder_end_object(b);
  }
  json_builder_end_array(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  emit_json(b);
}

std::vector<PosePerson> pose_people_for_frame(const BranchModel& model,
                                              const NvDsFrameMeta* frame) {
  for (NvDsMetaList* metas = frame->frame_user_meta_list; metas; metas = metas->next) {
    auto* user = static_cast<NvDsUserMeta*>(metas->data);
    if (!user || user->base_meta.meta_type != NVDSINFER_TENSOR_OUTPUT_META) continue;
    auto* tensor = static_cast<NvDsInferTensorMeta*>(user->user_meta_data);
    if (!tensor || static_cast<int>(tensor->unique_id) != model.gie_id ||
        tensor->num_output_layers == 0 || !tensor->out_buf_ptrs_host) continue;
    for (guint i = 0; i < tensor->num_output_layers; ++i) {
      NvDsInferLayerInfo layer = tensor->output_layers_info[i];
      layer.buffer = tensor->out_buf_ptrs_host[i];
      // nvinfer already hands over THIS frame's slice (gstnvinfer_meta_utils.cpp: host buffer +
      // numElements * elementSize * frame index), so no batch offset is added here. Adding
      // frame->batch_id again read past the end of the buffer for frames 4-7 of a batch of 8
      // and crashed the native process.
      auto people = parse_pose_tensor(layer, 0,
                                      static_cast<float>(model.inference.confidence),
                                      static_cast<float>(model.inference.iou),
                                      std::min(10, model.inference.max_objects));
      if (!people.empty()) return people;
    }
  }
  return {};
}

void emit_pose_metadata(BranchModel& model, const NvDsFrameMeta* frame,
                        const std::vector<PosePerson>& people) {
  WorkflowBranch& branch = *model.owner;
  const int source_id = static_cast<int>(frame->source_id);
  auto camera = branch.camera_keys.find(source_id);
  if (camera == branch.camera_keys.end()) return;
  const float input_width = 640.0F;
  const float input_height = 640.0F;
  // Where each person stands, for the per-person `zones` list: the raw pose tensor is in
  // the 640x640 network input, which nvinfer letterboxes the mux frame into, so undo that
  // before comparing with the camera's frame-normalized zone polygons.
  const double lb_mux_w = std::max(1, branch.mux_width), lb_mux_h = std::max(1, branch.mux_height);
  const double lb_scale = std::min(input_width / lb_mux_w, input_height / lb_mux_h);
  const double lb_pad_x = (input_width - lb_mux_w * lb_scale) / 2, lb_pad_y = (input_height - lb_mux_h * lb_scale) / 2;
  const auto camera_zones = branch.zones.find(source_id);

  std::string snapshot_path;
  auto snapshot_source = branch.snapshot_sources.find(source_id);
  if (snapshot_source != branch.snapshot_sources.end() && snapshot_source->second) {
    snapshot_path = write_snapshot_for_pts(*snapshot_source->second, frame->buf_pts);
  }

  // Image Measure nodes referencing this pose model use the people's boxes.
  // The raw pose tensor is in the 640x640 network input, which nvinfer
  // letterboxes the mux frame into (maintain-aspect-ratio, symmetric
  // padding), so undo that before normalizing to the frame.
  const bool has_measures = branch_measures_reference(branch, model.tool_key, camera->second);
  std::vector<MeasureOutcome> measurements;
  if (has_measures) {
    const double mux_w = std::max(1, branch.mux_width), mux_h = std::max(1, branch.mux_height);
    const double scale = std::min(input_width / mux_w, input_height / mux_h);
    const double pad_x = (input_width - mux_w * scale) / 2, pad_y = (input_height - mux_h * scale) / 2;
    std::vector<measure::Box> boxes;
    for (const auto& person : people) {
      boxes.push_back(measure::Box{(person.left - pad_x) / (mux_w * scale), (person.top - pad_y) / (mux_h * scale),
                                   person.width / (mux_w * scale), person.height / (mux_h * scale), "person"});
    }
    measurements = evaluate_measures(branch, model.tool_key, source_id, camera->second, frame->buf_pts, boxes);
  }

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "type");
  json_builder_add_string_value(b, "event");
  json_builder_set_member_name(b, "deployment_id");
  json_builder_add_string_value(b, branch.deployment_id.c_str());
  json_builder_set_member_name(b, "source_id");
  json_builder_add_int_value(b, source_id);
  if (!snapshot_path.empty()) {
    json_builder_set_member_name(b, "snapshot_path");
    json_builder_add_string_value(b, snapshot_path.c_str());
  }
  json_builder_set_member_name(b, "payload");
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "camera_key");
  json_builder_add_string_value(b, camera->second.c_str());
  json_builder_set_member_name(b, "frame_num");
  json_builder_add_int_value(b, frame->frame_num);
  json_builder_set_member_name(b, "frame_pts_ns");
  json_builder_add_int_value(b, static_cast<gint64>(frame->buf_pts));
  if (has_measures) add_measurements_json(b, measurements);
  json_builder_set_member_name(b, "models");
  json_builder_begin_object(b);

  // When this pose model IS the primary there is no separate detect entry:
  // event.models carries one entry per model, keyed by tool_key.
  const BranchModel& primary = branch.models.front();
  const bool pose_is_primary = &primary == &model;
  if (!pose_is_primary) {
  json_builder_set_member_name(b, primary.tool_key.c_str());
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "task");
  json_builder_add_string_value(b, "detect");
  json_builder_set_member_name(b, "objects");
  json_builder_begin_array(b);
  for (NvDsMetaList* objects = frame->obj_meta_list; objects; objects = objects->next) {
    auto* object = static_cast<NvDsObjectMeta*>(objects->data);
    if (static_cast<int>(object->unique_component_id) != primary.gie_id) continue;
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "track_id");
    json_builder_add_int_value(b, static_cast<gint64>(object->object_id));
    json_builder_set_member_name(b, "class_id");
    json_builder_add_int_value(b, object->class_id);
    json_builder_set_member_name(b, "class_name");
    json_builder_add_string_value(b, object->obj_label[0] ? object->obj_label : branch.class_name.c_str());
    json_builder_set_member_name(b, "confidence");
    json_builder_add_double_value(b, object->confidence);
    json_builder_set_member_name(b, "bbox");
    json_builder_begin_array(b);
    json_builder_add_double_value(b, object->rect_params.left / std::max(1, branch.mux_width));
    json_builder_add_double_value(b, object->rect_params.top / std::max(1, branch.mux_height));
    json_builder_add_double_value(b, object->rect_params.width / std::max(1, branch.mux_width));
    json_builder_add_double_value(b, object->rect_params.height / std::max(1, branch.mux_height));
    json_builder_end_array(b);
    json_builder_end_object(b);
  }
  json_builder_end_array(b);
  json_builder_end_object(b);
  }

  json_builder_set_member_name(b, model.tool_key.c_str());
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "task");
  json_builder_add_string_value(b, "pose");
  json_builder_set_member_name(b, "people");
  json_builder_begin_array(b);
  for (const auto& person : people) {
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "confidence");
    json_builder_add_double_value(b, person.confidence);
    json_builder_set_member_name(b, "bbox");
    json_builder_begin_array(b);
    json_builder_add_double_value(b, std::clamp(person.left / input_width, 0.0F, 1.0F));
    json_builder_add_double_value(b, std::clamp(person.top / input_height, 0.0F, 1.0F));
    json_builder_add_double_value(b, std::clamp(person.width / input_width, 0.0F, 1.0F));
    json_builder_add_double_value(b, std::clamp(person.height / input_height, 0.0F, 1.0F));
    json_builder_end_array(b);
    // Zones the person stands in. The anchor is the bottom-centre of the box (where the
    // feet meet the floor), the same anchor a detect zone event uses.
    json_builder_set_member_name(b, "zones");
    json_builder_begin_array(b);
    if (camera_zones != branch.zones.end()) {
      const Point anchor{(person.left - lb_pad_x) / (lb_mux_w * lb_scale) + (person.width / (lb_mux_w * lb_scale)) / 2,
                         (person.top - lb_pad_y) / (lb_mux_h * lb_scale) + person.height / (lb_mux_h * lb_scale)};
      for (const Zone& zone : camera_zones->second) {
        if (!point_in_polygon(anchor, zone.polygon)) continue;
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "id");
        json_builder_add_string_value(b, zone.id.c_str());
        json_builder_set_member_name(b, "name");
        json_builder_add_string_value(b, zone.name.c_str());
        json_builder_end_object(b);
      }
    }
    json_builder_end_array(b);
    json_builder_set_member_name(b, "keypoints");
    json_builder_begin_array(b);
    for (size_t i = 0; i < person.keypoints.size(); ++i) {
      const auto& point = person.keypoints[i];
      json_builder_begin_object(b);
      json_builder_set_member_name(b, "index");
      json_builder_add_int_value(b, static_cast<gint64>(i));
      json_builder_set_member_name(b, "x");
      json_builder_add_double_value(b, std::clamp(point.x / input_width, 0.0F, 1.0F));
      json_builder_set_member_name(b, "y");
      json_builder_add_double_value(b, std::clamp(point.y / input_height, 0.0F, 1.0F));
      json_builder_set_member_name(b, "confidence");
      json_builder_add_double_value(b, point.confidence);
      json_builder_end_object(b);
    }
    json_builder_end_array(b);
    json_builder_end_object(b);
  }
  json_builder_end_array(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  json_builder_end_object(b);
  emit_json(b);
}

void emit_primary_pose_metadata(WorkflowBranch& branch, const NvDsFrameMeta* frame) {
  BranchModel& primary = branch.models.front();
  const int source_id = static_cast<int>(frame->source_id);
  if (branch.camera_keys.find(source_id) == branch.camera_keys.end()) return;
  const auto people = pose_people_for_frame(primary, frame);
  const gint64 now = g_get_monotonic_time();
  if (!people.empty()) {
    branch.last_primary_object_seen_us[source_id] = now;
    branch.primary_empty_reported[source_id] = false;
  } else {
    // Same empty-scene rule as a detect primary: logic that mirrors what it
    // sees must learn the scene is empty, once, after a second of nothing.
    if (branch.primary_empty_reported[source_id]) return;
    auto seen = branch.last_primary_object_seen_us.find(source_id);
    if (seen == branch.last_primary_object_seen_us.end()) {
      branch.last_primary_object_seen_us[source_id] = now;
      return;
    }
    if (now - seen->second < kPrimaryEmptyAfterUs) return;
    branch.primary_empty_reported[source_id] = true;
  }
  if (!people.empty() && now - branch.last_primary_metadata_emit_us[source_id] < 200000) return;
  branch.last_primary_metadata_emit_us[source_id] = now;
  emit_pose_metadata(primary, frame, people);
}

GstPadProbeReturn secondary_output_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto& model = *static_cast<BranchModel*>(user_data);
  if (!(GST_PAD_PROBE_INFO_TYPE(info) & GST_PAD_PROBE_TYPE_BUFFER) || !model.owner) {
    return GST_PAD_PROBE_OK;
  }
  __atomic_add_fetch(&model.inferred_buffers, 1, __ATOMIC_RELAXED);
  GstBuffer* buffer = GST_PAD_PROBE_INFO_BUFFER(info);
  NvDsBatchMeta* batch = gst_buffer_get_nvds_batch_meta(buffer);
  if (!batch) return GST_PAD_PROBE_OK;
  const gint64 now = g_get_monotonic_time();
  for (NvDsMetaList* frames = batch->frame_meta_list; frames; frames = frames->next) {
    auto* frame = static_cast<NvDsFrameMeta*>(frames->data);
    const int source_id = static_cast<int>(frame->source_id);
    if (now - model.last_emit_by_source[source_id] < 200000) continue;
    auto people = pose_people_for_frame(model, frame);
    if (people.empty()) continue;
    model.last_emit_by_source[source_id] = now;
    emit_pose_metadata(model, frame, people);
  }
  return GST_PAD_PROBE_OK;
}

void emit_preview_overlays(const WorkflowBranch& branch, const NvDsFrameMeta* frame) {
  if (!g_manager || !frame) return;
  const int source_id = static_cast<int>(frame->source_id);

  auto camera = branch.camera_keys.find(source_id);
  if (camera == branch.camera_keys.end()) return;
  const gint64 now = g_get_monotonic_time();
  // (session id, own ref on its overlay data channel or null), taken under the lock so the
  // channel outlives a stop_preview racing this send.
  std::vector<std::pair<std::string, GObject*>> sessions;
  {
    std::lock_guard<std::mutex> lock(g_manager->preview_mutex);
    for (auto& [session_id, subscription] : g_manager->overlay_subscriptions) {
      if (subscription.deployment_id != branch.deployment_id ||
          subscription.camera_key != camera->second ||
          now - subscription.last_emit_us < 33333) continue;  // bounded at 30 updates/s
      subscription.last_emit_us = now;
      sessions.emplace_back(session_id, subscription.channel ? G_OBJECT(g_object_ref(subscription.channel)) : nullptr);
    }
  }
  if (sessions.empty()) return;

  // A pose primary has no objects to draw; its people come from the tensor output. Parsed
  // once per frame, only when a viewer is subscribed. Coordinates are in the 640x640
  // letterboxed network input, so map them back to the mux frame (normalized 0-1).
  std::vector<PosePerson> overlay_people;
  if (!branch.models.empty() && branch.models.front().task == "pose") {
    overlay_people = pose_people_for_frame(branch.models.front(), frame);
  }
  const double ov_mux_w = std::max(1, branch.mux_width), ov_mux_h = std::max(1, branch.mux_height);
  const double ov_scale = std::min(640.0 / ov_mux_w, 640.0 / ov_mux_h);
  const double ov_pad_x = (640.0 - ov_mux_w * ov_scale) / 2, ov_pad_y = (640.0 - ov_mux_h * ov_scale) / 2;
  auto ov_x = [&](double v) { return std::clamp((v - ov_pad_x) / (ov_mux_w * ov_scale), 0.0, 1.0); };
  auto ov_y = [&](double v) { return std::clamp((v - ov_pad_y) / (ov_mux_h * ov_scale), 0.0, 1.0); };

  for (const auto& [session_id, channel] : sessions) {
    JsonBuilder* b = json_builder_new();
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "type");
    json_builder_add_string_value(b, "preview_overlay");
    json_builder_set_member_name(b, "session_id");
    json_builder_add_string_value(b, session_id.c_str());
    json_builder_set_member_name(b, "metadata");
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "deployment_id");
    json_builder_add_string_value(b, branch.deployment_id.c_str());
    json_builder_set_member_name(b, "camera_key");
    json_builder_add_string_value(b, camera->second.c_str());
    json_builder_set_member_name(b, "frame_num");
    json_builder_add_int_value(b, frame->frame_num);
    // The decoded frame's PTS, for matching the overlay to a video frame later.
    json_builder_set_member_name(b, "frame_pts_ns");
    json_builder_add_int_value(b, static_cast<gint64>(frame->buf_pts));
    json_builder_set_member_name(b, "objects");
    json_builder_begin_array(b);
    int object_count = 0;
    const int primary_gie = branch.models.empty() ? -1 : branch.models.front().gie_id;
    for (NvDsMetaList* items = frame->obj_meta_list; items && object_count < 100; items = items->next) {
      auto* object = static_cast<NvDsObjectMeta*>(items->data);
      if (!object || (primary_gie >= 0 && static_cast<int>(object->unique_component_id) != primary_gie)) continue;
      json_builder_begin_object(b);
      json_builder_set_member_name(b, "track_id");
      json_builder_add_int_value(b, static_cast<gint64>(object->object_id));
      json_builder_set_member_name(b, "class_id");
      json_builder_add_int_value(b, object->class_id);
      json_builder_set_member_name(b, "class_name");
      json_builder_add_string_value(b, object->obj_label[0] ? object->obj_label : branch.class_name.c_str());
      json_builder_set_member_name(b, "confidence");
      json_builder_add_double_value(b, object->confidence);
      json_builder_set_member_name(b, "bbox");
      json_builder_begin_array(b);
      json_builder_add_double_value(b, object->rect_params.left / std::max(1, branch.mux_width));
      json_builder_add_double_value(b, object->rect_params.top / std::max(1, branch.mux_height));
      json_builder_add_double_value(b, object->rect_params.width / std::max(1, branch.mux_width));
      json_builder_add_double_value(b, object->rect_params.height / std::max(1, branch.mux_height));
      json_builder_end_array(b);
      json_builder_end_object(b);
      object_count++;
    }
    json_builder_end_array(b);
    // people: [{confidence, bbox [x,y,w,h], in_zone, keypoints [[x,y,confidence], ...]}]
    json_builder_set_member_name(b, "people");
    json_builder_begin_array(b);
    const auto overlay_zones = branch.zones.find(source_id);
    for (const auto& person : overlay_people) {
      const double box_x = ov_x(person.left), box_y = ov_y(person.top);
      const double box_w = person.width / (ov_mux_w * ov_scale), box_h = person.height / (ov_mux_h * ov_scale);
      bool in_zone = false;
      if (overlay_zones != branch.zones.end()) {
        const Point anchor{box_x + box_w / 2, box_y + box_h};  // feet: bottom-centre of the box
        for (const Zone& zone : overlay_zones->second) {
          if (point_in_polygon(anchor, zone.polygon)) { in_zone = true; break; }
        }
      }
      json_builder_begin_object(b);
      json_builder_set_member_name(b, "confidence");
      json_builder_add_double_value(b, person.confidence);
      json_builder_set_member_name(b, "bbox");
      json_builder_begin_array(b);
      json_builder_add_double_value(b, box_x);
      json_builder_add_double_value(b, box_y);
      json_builder_add_double_value(b, std::clamp(box_w, 0.0, 1.0));
      json_builder_add_double_value(b, std::clamp(box_h, 0.0, 1.0));
      json_builder_end_array(b);
      json_builder_set_member_name(b, "in_zone");
      json_builder_add_boolean_value(b, in_zone);
      json_builder_set_member_name(b, "keypoints");
      json_builder_begin_array(b);
      for (const auto& point : person.keypoints) {
        json_builder_begin_array(b);
        json_builder_add_double_value(b, ov_x(point.x));
        json_builder_add_double_value(b, ov_y(point.y));
        json_builder_add_double_value(b, point.confidence);
        json_builder_end_array(b);
      }
      json_builder_end_array(b);
      json_builder_end_object(b);
    }
    json_builder_end_array(b);
    json_builder_set_member_name(b, "zones");
    json_builder_begin_array(b);
    auto zones = branch.zones.find(source_id);
    if (zones != branch.zones.end()) {
      for (const auto& zone : zones->second) {
        json_builder_begin_object(b);
        json_builder_set_member_name(b, "id");
        json_builder_add_string_value(b, zone.id.c_str());
        json_builder_set_member_name(b, "name");
        json_builder_add_string_value(b, zone.name.c_str());
        json_builder_set_member_name(b, "polygon");
        json_builder_begin_array(b);
        for (const auto& point : zone.polygon) {
          json_builder_begin_object(b);
          json_builder_set_member_name(b, "x");
          json_builder_add_double_value(b, point.x);
          json_builder_set_member_name(b, "y");
          json_builder_add_double_value(b, point.y);
          json_builder_end_object(b);
        }
        json_builder_end_array(b);
        json_builder_end_object(b);
      }
    }
    json_builder_end_array(b);
    json_builder_end_object(b);
    json_builder_end_object(b);
    // Once the viewer's data channel is open the metadata goes straight to the browser;
    // until then (or without one) it takes the signalling relay as before.
    bool sent = false;
    if (channel) {
      GstWebRTCDataChannelState state = GST_WEBRTC_DATA_CHANNEL_STATE_CLOSED;
      g_object_get(channel, "ready-state", &state, nullptr);
      if (state == GST_WEBRTC_DATA_CHANNEL_STATE_OPEN) {
        JsonNode* root = json_builder_get_root(b);
        JsonNode* metadata = json_object_get_member(json_node_get_object(root), "metadata");
        gchar* text = metadata ? json_to_string(metadata, FALSE) : nullptr;
        if (text) {
          g_signal_emit_by_name(channel, "send-string", text);
          sent = true;
        }
        g_free(text);
        json_node_free(root);
      }
    }
    if (sent) {
      g_object_unref(b);
    } else {
      emit_json(b);
    }
    if (channel) g_object_unref(channel);
  }
}

// branch_zone_probe evaluates this Workflow's zones against the batch's
// detections. It runs on the tracker's src pad, so object_id is a stable track
// rather than a per-frame detection index.
//
// The state machine is v1's, unchanged: a track must be confirmed OUTSIDE
// before an entry is legal (appearing inside a polygon is occupancy, not an
// entry), entries need min_track_frames consecutive inside frames, exits need
// at least kMinimumExitFrames, and a neutral hysteresis band around the
// boundary neither arms nor fires so bbox jitter cannot produce an event storm.
