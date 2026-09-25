// Where nvvideoconvert runs its surface conversion (NvBufSurfTransform).
//
// Uploading host-memory frames into NVMM on the Jetson's default (VIC) path
// intermittently fails under sustained inference on JetPack 6.2 / DeepStream
// 7.1: "nvbufsurftransform_copy: Failed in mem copy", then
// cudaErrorIllegalAddress poisons the process's CUDA context — inference stops
// and the next preview segfaults. Only the GigE/MVS path does such an upload
// (RTSP decodes straight into NVMM), which is why only GigE Edges hit it.
// Reproduced 2026-09-24 on the .245 Orin without a camera (videotestsrc BGR ->
// videoconvert -> nvvideoconvert -> nvstreammux -> nvinfer, production engine
// and config): every run with the upload on VIC failed within 19 s–1 min 40 s,
// whether mux/nvinfer ran on VIC or GPU; with only the upload on the GPU it ran
// clean. EDGE_COMPUTE_HW=default restores the platform default without a
// rebuild.
constexpr int kComputeHwGpu = 1;  // NvBufSurfTransformCompute_GPU

bool use_gpu_upload() {
  static const bool gpu = [] {
    const char* value = g_getenv("EDGE_COMPUTE_HW");
    return !(value && std::string(value) == "default");
  }();
  return gpu;
}

// Runs a host-memory -> NVMM nvvideoconvert on the GPU when the element
// supports compute-hw; other platforms keep their default.
void use_gpu_for_upload(GstElement* nvvideoconvert) {
  if (!nvvideoconvert || !use_gpu_upload()) return;
  if (g_object_class_find_property(G_OBJECT_GET_CLASS(nvvideoconvert), "compute-hw"))
    g_object_set(nvvideoconvert, "compute-hw", kComputeHwGpu, nullptr);
}

// Once a second consumer joins the NVMM tee (e.g. a live-preview leg) and the
// stream renegotiates, the GPU-uploaded GigE surfaces are readable only on the
// GPU: VIC and CPU reads of the same surface return zeros. Verified 2026-09-25
// on edge-8gb-tl5 by sampling luma at the nvstreammux sink (0 after a preview
// attached) while GPU-scaled inference kept detecting at 0.94-0.98. So every
// consumer of such a feed must convert on the GPU.
bool branch_needs_gpu_scaling(const Manager& manager, JsonArray* cameras) {
  if (!use_gpu_upload() || !cameras) return false;
  for (guint i = 0; i < json_array_get_length(cameras); ++i) {
    auto source = manager.sources.find(json_array_get_string_element(cameras, i));
    if (source != manager.sources.end() && source->second->spec.source_kind == "mvs") return true;
  }
  return false;
}
