bool preview_lifetime_self_test() {
  // Exercise the production closure/context ownership without a camera or
  // encoder: releasing the last external reference must finalize its owner.
  GstElement* owner = gst_bin_new("preview-lifetime-test");
  bool finalized = false;
  g_object_weak_ref(G_OBJECT(owner), [](gpointer data, GObject*) {
    *static_cast<bool*>(data) = true;
  }, &finalized);
  g_signal_connect_data(owner, "notify::name", G_CALLBACK(+[](GObject*, GParamSpec*, gpointer) {}),
                        preview_ctx_new("test", owner), preview_ctx_free,
                        static_cast<GConnectFlags>(0));
  gst_object_unref(owner);
  return finalized;
}

bool pose_parser_self_test() {
  constexpr int features = 56;
  constexpr int candidates = 12;
  std::vector<float> raw(features * candidates, 0.0F);
  auto set = [&](int feature, int candidate, float value) {
    raw[feature * candidates + candidate] = value;
  };
  for (int candidate = 0; candidate < candidates; ++candidate) {
    const float x = 30.0F + static_cast<float>(candidate % 4) * 150.0F;
    const float y = 40.0F + static_cast<float>(candidate / 4) * 180.0F;
    set(0, candidate, x);
    set(1, candidate, y);
    set(2, candidate, 40.0F);
    set(3, candidate, 80.0F);
    set(4, candidate, 0.9F);
    for (int keypoint = 0; keypoint < 17; ++keypoint) {
      set(5 + keypoint * 3, candidate, x);
      set(6 + keypoint * 3, candidate, y);
      set(7 + keypoint * 3, candidate, 0.8F);
    }
  }
  NvDsInferLayerInfo raw_layer{};
  raw_layer.buffer = raw.data();
  raw_layer.inferDims.numDims = 2;
  raw_layer.inferDims.d[0] = features;
  raw_layer.inferDims.d[1] = candidates;
  auto parsed = parse_pose_tensor(raw_layer, 0, 0.5F, 0.45F, 10);
  if (parsed.size() != 10 || parsed[0].keypoints.size() != 17) return false;

  constexpr int end_features = 57;
  std::vector<float> end_to_end(end_features, 0.0F);
  end_to_end[0] = 10.0F;
  end_to_end[1] = 20.0F;
  end_to_end[2] = 110.0F;
  end_to_end[3] = 220.0F;
  end_to_end[4] = 0.95F;
  for (int keypoint = 0; keypoint < 17; ++keypoint) {
    end_to_end[6 + keypoint * 3] = 20.0F;
    end_to_end[7 + keypoint * 3] = 30.0F;
    end_to_end[8 + keypoint * 3] = 0.7F;
  }
  NvDsInferLayerInfo end_layer{};
  end_layer.buffer = end_to_end.data();
  end_layer.inferDims.numDims = 2;
  end_layer.inferDims.d[0] = 1;
  end_layer.inferDims.d[1] = end_features;
  parsed = parse_pose_tensor(end_layer, 0, 0.5F, 0.45F, 10);
  return parsed.size() == 1 && parsed[0].keypoints.size() == 17 &&
         std::abs(parsed[0].width - 100.0F) < 0.001F;
}

bool fatal_cuda_error_self_test() {
  return is_fatal_cuda_error("cudaErrorIllegalAddress", "") &&
         is_fatal_cuda_error("TensorRT failure", "CUDA error 700: an illegal memory access") &&
         is_fatal_cuda_error("failure", "cuda_err_no: 700") &&
         is_fatal_gpu_pipeline_error("Buffer conversion failed", "",
                                     "branch-deployment-candidate-1-infer-0") &&
         !is_fatal_gpu_pipeline_error("Buffer conversion failed", "", "camera-convert") &&
         !is_fatal_gpu_pipeline_error("camera disconnected", "resource temporarily unavailable",
                                      "camera-source");
}

}  // namespace

