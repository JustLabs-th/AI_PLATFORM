#include <nvdsinfer_custom_impl.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdio>
#include <vector>

namespace {

std::atomic<unsigned long long> parser_calls{0};

void log_parser_sample(const NvDsInferLayerInfo& layer, int rows, int columns,
                       float max_confidence, std::size_t parsed_objects) {
  const auto call = parser_calls.fetch_add(1, std::memory_order_relaxed) + 1;
  // Keep this diagnostic cheap enough for production while still making parser
  // regressions visible in journalctl. The first sample confirms the deployed
  // engine contract; periodic samples distinguish "model returned nothing"
  // from "the parser was never called" without logging every frame.
  if (call != 1 && call % 300 != 0) return;
  std::fprintf(stderr,
               "[yolo-parser] call=%llu dims=%dx%d dtype=%d max_conf=%.5f objects=%zu\n",
               call, rows, columns, static_cast<int>(layer.dataType), max_confidence,
               parsed_objects);
  if (call == 1 && columns == 6 && layer.buffer) {
    const auto* output = static_cast<const float*>(layer.buffer);
    for (int row = 0; row < std::min(rows, 5); ++row) {
      const float* value = output + row * 6;
      std::fprintf(stderr,
                   "[yolo-parser] row=%d values=%.5f,%.5f,%.5f,%.5f,%.5f,%.5f\n",
                   row, value[0], value[1], value[2], value[3], value[4], value[5]);
    }
  }
}

float value_at(const float* data, bool features_first, int feature, int candidate,
               int feature_count, int candidate_count) {
  return features_first ? data[feature * candidate_count + candidate]
                        : data[candidate * feature_count + feature];
}

}  // namespace

extern "C" bool NvDsInferParseYolo(
    const std::vector<NvDsInferLayerInfo>& output_layers,
    const NvDsInferNetworkInfo& network,
    const NvDsInferParseDetectionParams& parameters,
    std::vector<NvDsInferParseObjectInfo>& objects) {
  if (output_layers.empty() || !output_layers[0].buffer || parameters.numClassesConfigured == 0) return false;
  const NvDsInferLayerInfo& layer = output_layers[0];
  if (layer.inferDims.numDims < 2) return false;

  const int a = layer.inferDims.d[layer.inferDims.numDims - 2];
  const int b = layer.inferDims.d[layer.inferDims.numDims - 1];
  const int expected_features = 4 + static_cast<int>(parameters.numClassesConfigured);
  bool features_first = a == expected_features;
  int feature_count = features_first ? a : b;
  int candidate_count = features_first ? b : a;

  // Ultralytics YOLO26 exports an end-to-end tensor shaped [N, 300, 6]:
  // x1, y1, x2, y2, confidence, class_id. It already includes NMS, unlike
  // the raw YOLO tensor handled below.
  if (!features_first && b == 6) {
    const auto* output = static_cast<const float*>(layer.buffer);
    float max_confidence = 0.0F;
    for (int candidate = 0; candidate < a; ++candidate) {
      const float* row = output + candidate * 6;
      const int class_id = static_cast<int>(std::lround(row[5]));
      if (class_id < 0 || class_id >= static_cast<int>(parameters.numClassesConfigured)) continue;
      const float score = row[4];
      if (std::isfinite(score)) max_confidence = std::max(max_confidence, score);
      if (score < parameters.perClassPreclusterThreshold[class_id]) continue;
      const float left = std::clamp(row[0], 0.0F, static_cast<float>(network.width));
      const float top = std::clamp(row[1], 0.0F, static_cast<float>(network.height));
      const float right = std::clamp(row[2], 0.0F, static_cast<float>(network.width));
      const float bottom = std::clamp(row[3], 0.0F, static_cast<float>(network.height));
      if (right <= left || bottom <= top) continue;
      NvDsInferParseObjectInfo object{};
      object.classId = static_cast<unsigned int>(class_id);
      object.left = left;
      object.top = top;
      object.width = right - left;
      object.height = bottom - top;
      object.detectionConfidence = score;
      objects.push_back(object);
    }
    log_parser_sample(layer, a, b, max_confidence, objects.size());
    return true;
  }
  if (feature_count < expected_features || feature_count > 512 || candidate_count <= 0) return false;

  const auto* output = static_cast<const float*>(layer.buffer);
  float max_confidence = 0.0F;
  for (int candidate = 0; candidate < candidate_count; ++candidate) {
    int best_class = -1;
    float best_score = 0.0F;
    for (unsigned int class_id = 0; class_id < parameters.numClassesConfigured; ++class_id) {
      const float score = value_at(output, features_first, 4 + static_cast<int>(class_id),
                                   candidate, feature_count, candidate_count);
      if (score > best_score) {
        best_score = score;
        best_class = static_cast<int>(class_id);
      }
    }
    if (std::isfinite(best_score)) max_confidence = std::max(max_confidence, best_score);
    if (best_class < 0 || best_score < parameters.perClassPreclusterThreshold[best_class]) continue;

    const float center_x = value_at(output, features_first, 0, candidate, feature_count, candidate_count);
    const float center_y = value_at(output, features_first, 1, candidate, feature_count, candidate_count);
    const float width = value_at(output, features_first, 2, candidate, feature_count, candidate_count);
    const float height = value_at(output, features_first, 3, candidate, feature_count, candidate_count);
    float left = center_x - width * 0.5F;
    float top = center_y - height * 0.5F;
    float right = center_x + width * 0.5F;
    float bottom = center_y + height * 0.5F;
    left = std::clamp(left, 0.0F, static_cast<float>(network.width));
    top = std::clamp(top, 0.0F, static_cast<float>(network.height));
    right = std::clamp(right, 0.0F, static_cast<float>(network.width));
    bottom = std::clamp(bottom, 0.0F, static_cast<float>(network.height));
    if (right <= left || bottom <= top) continue;

    NvDsInferParseObjectInfo object{};
    object.classId = static_cast<unsigned int>(best_class);
    object.left = left;
    object.top = top;
    object.width = right - left;
    object.height = bottom - top;
    object.detectionConfidence = best_score;
    objects.push_back(object);
  }
  log_parser_sample(layer, a, b, max_confidence, objects.size());
  return true;
}

CHECK_CUSTOM_PARSE_FUNC_PROTOTYPE(NvDsInferParseYolo);
