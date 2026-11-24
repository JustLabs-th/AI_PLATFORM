struct BranchLeg {
  GstElement* queue{};
  GstElement* sink{};   // only used by inference-less branches
  GstPad* tee_pad{};    // request pad on the camera's NVMM tee
  GstPad* mux_pad{};    // request pad on the branch's nvstreammux, if any
  int source_id{-1};    // mux pad index, stable per camera
  gint64 buffers{};
  bool attached() const { return queue != nullptr; }
};

// Per-Workflow inference settings. Either point at a ready-made nvinfer config
// (config_path) or supply the pieces and let the manager generate one.
struct BranchInference {
  std::string config_path;   // used as-is when set
  std::string engine_path;
  std::string parser_lib;
  double confidence{0.5};
  double iou{0.45};
  int max_objects{300};
  int num_classes{1};
  // nvinfer `interval`: consecutive batches skipped between two inferences (0 = every frame).
  int interval{0};
  std::vector<std::string> class_names;
};

struct WorkflowBranch;

struct BranchModel {
  std::string tool_key;
  std::string task{"detect"};
  std::string stage{"primary"};
  std::string operate_on;
  std::string trigger_model;
  std::vector<std::string> trigger_classes;
  int activation_ms{5000};
  int gie_id{};
  BranchInference inference;
  GstElement* infer{};
  GstElement* queue{};
  GstElement* sink{};
  GstPad* tee_pad{};
  std::string generated_config;
  std::string primary_class_name{"object"};
  gint64 active_until_us{};
  std::map<int, gint64> last_emit_by_source;
  gint64 inferred_buffers{};
  gint64 prev_inferred_buffers{};
  gint64 candidate_buffers{};
  gint64 prev_candidate_buffers{};
  gint64 engine_bytes{};
  WorkflowBranch* owner{};
  bool failed{};
  std::string last_error;
};

struct BranchTracker {
  bool enabled{true};
  std::string ll_lib;
  std::string ll_config;
  int width{640};
  int height{384};
};

// --- zones -------------------------------------------------------------------
//
// Ported verbatim from the v1 runtime (src/main.cpp). The migration must not
// change what a published Workflow detects — only where the frames come from —
// so the geometry, the hysteresis band, and the entry/exit debounce rules are
// kept identical rather than reimplemented.

