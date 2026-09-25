#ifdef HAVE_MVS
namespace mvs {

struct Request {
  std::string request_id;
  std::string op;  // discover | read | apply
  std::string serial_number;
  std::string device_ip;
  std::string pixel_format;
  double exposure_us{0}, gain_db{0}, frame_rate{0};
  double crop_x{0}, crop_y{0}, crop_w{0}, crop_h{0};
  int width{0}, height{0}, offset_x{0}, offset_y{0};
  bool reverse_x{false}, reverse_y{false};
  bool reset{false}, full_frame{false}, auto_config{false};
};

std::string cstr(const void* s) {
  return s ? std::string(reinterpret_cast<const char*>(s)) : std::string();
}

std::string ip_to_string(unsigned int ip) {
  char buf[16];
  std::snprintf(buf, sizeof(buf), "%u.%u.%u.%u", (ip >> 24) & 0xFFu, (ip >> 16) & 0xFFu,
                (ip >> 8) & 0xFFu, ip & 0xFFu);
  return std::string(buf);
}

int snap(double value, int inc, int lo, int hi) {
  if (inc <= 0) inc = 1;
  int v = static_cast<int>(std::lround(value / inc)) * inc;
  if (v < lo) v = lo;
  if (v > hi) v = hi;
  return v;
}

double round4(double v) { return std::round(v * 10000.0) / 10000.0; }

double get_float(void* h, const char* key) {
  MVCC_FLOATVALUE v;
  std::memset(&v, 0, sizeof(v));
  return MV_CC_GetFloatValue(h, key, &v) == MV_OK ? static_cast<double>(v.fCurValue) : 0.0;
}
struct IntMeta { int cur{0}, max{0}, inc{1}; };
IntMeta get_int(void* h, const char* key) {
  MVCC_INTVALUE v;
  std::memset(&v, 0, sizeof(v));
  if (MV_CC_GetIntValue(h, key, &v) != MV_OK) return IntMeta{};
  IntMeta m;
  m.cur = static_cast<int>(v.nCurValue);
  m.max = static_cast<int>(v.nMax);
  m.inc = v.nInc ? static_cast<int>(v.nInc) : 1;
  return m;
}
unsigned int get_enum(void* h, const char* key) {
  MVCC_ENUMVALUE v;
  std::memset(&v, 0, sizeof(v));
  return MV_CC_GetEnumValue(h, key, &v) == MV_OK ? v.nCurValue : 0u;
}
bool get_bool(void* h, const char* key) {
  bool v = false;
  return MV_CC_GetBoolValue(h, key, &v) == MV_OK ? v : false;
}

std::string pixfmt_name(unsigned int e) {
  switch (e) {
    case PixelType_Gvsp_Mono8: return "Mono8";
    case PixelType_Gvsp_BayerRG8: return "BayerRG8";
    case PixelType_Gvsp_RGB8_Packed: return "RGB8";
    default: return "";
  }
}
unsigned int pixfmt_value(const std::string& n) {
  if (n == "Mono8") return PixelType_Gvsp_Mono8;
  if (n == "BayerRG8") return PixelType_Gvsp_BayerRG8;
  if (n == "RGB8") return PixelType_Gvsp_RGB8_Packed;
  return 0u;
}

// Scoped MVS handle: CloseDevice + DestroyHandle on every exit path.
struct Handle {
  void* h{nullptr};
  ~Handle() {
    if (h) {
      MV_CC_CloseDevice(h);
      MV_CC_DestroyHandle(h);
    }
  }
};

bool enum_gige(MV_CC_DEVICE_INFO_LIST& list) {
  std::memset(&list, 0, sizeof(list));
  return MV_CC_EnumDevices(MV_GIGE_DEVICE, &list) == MV_OK;
}

// Opens the camera matching serial+ip with a short retry on ACCESS_DENIED — a
// preview process or another client may be a few hundred ms from releasing it.
int open_matching(Handle& cam, const std::string& serial, const std::string& ip,
                  std::string& err) {
  MV_CC_DEVICE_INFO_LIST list;
  if (!enum_gige(list)) {
    err = "MVS discovery failed";
    return -1;
  }
  MV_CC_DEVICE_INFO* match = nullptr;
  for (unsigned int i = 0; i < list.nDeviceNum; ++i) {
    MV_CC_DEVICE_INFO* d = list.pDeviceInfo[i];
    if (!d || d->nTLayerType != MV_GIGE_DEVICE) continue;
    const auto& g = d->SpecialInfo.stGigEInfo;
    if (cstr(g.chSerialNumber) == serial && ip_to_string(g.nCurrentIp) == ip) {
      match = d;
      break;
    }
  }
  if (!match) {
    err = "selected GigE camera is not currently discoverable";
    return -1;
  }
  if (MV_CC_CreateHandle(&cam.h, match) != MV_OK) {
    cam.h = nullptr;
    err = "create camera handle failed";
    return -1;
  }
  const unsigned int access_denied = MV_E_ACCESS_DENIED;
  int ret = static_cast<int>(access_denied);
  for (int attempt = 0; attempt < 4; ++attempt) {
    ret = MV_CC_OpenDevice(cam.h, MV_ACCESS_Exclusive, 0);
    if (ret == MV_OK || static_cast<unsigned int>(ret) != access_denied) break;
    g_usleep(400 * 1000);
  }
  if (ret != MV_OK) {
    char buf[96];
    std::snprintf(buf, sizeof(buf),
                  "open camera failed: 0x%x (stop any other camera client first)", ret);
    err = buf;
    MV_CC_DestroyHandle(cam.h);
    cam.h = nullptr;
    return -1;
  }
  return 0;
}

void run_discover(const std::string& rid) {
  MV_CC_DEVICE_INFO_LIST list;
  if (!enum_gige(list)) {
    emit_mvs_error(rid, "MVS discovery failed");
    return;
  }
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "devices");
  json_builder_begin_array(b);
  for (unsigned int i = 0; i < list.nDeviceNum; ++i) {
    MV_CC_DEVICE_INFO* d = list.pDeviceInfo[i];
    if (!d || d->nTLayerType != MV_GIGE_DEVICE) continue;
    const auto& g = d->SpecialInfo.stGigEInfo;
    json_builder_begin_object(b);
    json_builder_set_member_name(b, "model");
    json_builder_add_string_value(b, cstr(g.chModelName).c_str());
    json_builder_set_member_name(b, "device_ip");
    json_builder_add_string_value(b, ip_to_string(g.nCurrentIp).c_str());
    json_builder_set_member_name(b, "serial_number");
    json_builder_add_string_value(b, cstr(g.chSerialNumber).c_str());
    json_builder_set_member_name(b, "nic_ip");
    json_builder_add_string_value(b, ip_to_string(g.nNetExport).c_str());
    json_builder_end_object(b);
  }
  json_builder_end_array(b);
  json_builder_end_object(b);
  JsonNode* data = json_builder_get_root(b);
  emit_mvs_result_ok(rid, data);
  g_object_unref(b);
}

void run_read(const Request& req) {
  Handle cam;
  std::string err;
  if (open_matching(cam, req.serial_number, req.device_ip, err) != 0) {
    emit_mvs_error(req.request_id, err);
    return;
  }
  void* h = cam.h;
  const double exposure = get_float(h, "ExposureTime");
  const double gain = get_float(h, "Gain");
  const double fps = get_float(h, "AcquisitionFrameRate");
  const std::string pixfmt = pixfmt_name(get_enum(h, "PixelFormat"));
  const IntMeta w = get_int(h, "Width");
  const IntMeta ht = get_int(h, "Height");
  const IntMeta ox = get_int(h, "OffsetX");
  const IntMeta oy = get_int(h, "OffsetY");
  int wmax = get_int(h, "WidthMax").cur;
  if (wmax <= 0) wmax = w.cur;
  int hmax = get_int(h, "HeightMax").cur;
  if (hmax <= 0) hmax = ht.cur;
  const bool rx = get_bool(h, "ReverseX");
  const bool ry = get_bool(h, "ReverseY");
  double cx = 0, cy = 0, cw = 0, ch = 0;
  if (wmax > 0 && hmax > 0 && !(w.cur >= wmax && ht.cur >= hmax)) {
    cx = round4(static_cast<double>(ox.cur) / wmax);
    cy = round4(static_cast<double>(oy.cur) / hmax);
    cw = round4(static_cast<double>(w.cur) / wmax);
    ch = round4(static_cast<double>(ht.cur) / hmax);
  }

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "device_ip");
  json_builder_add_string_value(b, req.device_ip.c_str());
  json_builder_set_member_name(b, "serial_number");
  json_builder_add_string_value(b, req.serial_number.c_str());
  json_builder_set_member_name(b, "exposure_us");
  json_builder_add_double_value(b, exposure);
  json_builder_set_member_name(b, "gain_db");
  json_builder_add_double_value(b, gain);
  json_builder_set_member_name(b, "frame_rate");
  json_builder_add_double_value(b, fps);
  json_builder_set_member_name(b, "pixel_format");
  json_builder_add_string_value(b, pixfmt.c_str());
  json_builder_set_member_name(b, "width");
  json_builder_add_int_value(b, w.cur);
  json_builder_set_member_name(b, "height");
  json_builder_add_int_value(b, ht.cur);
  json_builder_set_member_name(b, "offset_x");
  json_builder_add_int_value(b, ox.cur);
  json_builder_set_member_name(b, "offset_y");
  json_builder_add_int_value(b, oy.cur);
  json_builder_set_member_name(b, "width_max");
  json_builder_add_int_value(b, wmax);
  json_builder_set_member_name(b, "height_max");
  json_builder_add_int_value(b, hmax);
  json_builder_set_member_name(b, "crop_x");
  json_builder_add_double_value(b, cx);
  json_builder_set_member_name(b, "crop_y");
  json_builder_add_double_value(b, cy);
  json_builder_set_member_name(b, "crop_w");
  json_builder_add_double_value(b, cw);
  json_builder_set_member_name(b, "crop_h");
  json_builder_add_double_value(b, ch);
  json_builder_set_member_name(b, "reverse_x");
  json_builder_add_boolean_value(b, rx ? TRUE : FALSE);
  json_builder_set_member_name(b, "reverse_y");
  json_builder_add_boolean_value(b, ry ? TRUE : FALSE);
  json_builder_set_member_name(b, "warnings");
  json_builder_begin_array(b);
  json_builder_end_array(b);
  json_builder_end_object(b);
  JsonNode* data = json_builder_get_root(b);
  emit_mvs_result_ok(req.request_id, data);
  g_object_unref(b);
}

void run_apply(const Request& req) {
  Handle cam;
  std::string err;
  if (open_matching(cam, req.serial_number, req.device_ip, err) != 0) {
    emit_mvs_error(req.request_id, err);
    return;
  }
  void* h = cam.h;
  std::vector<std::string> applied, warnings;
  auto attempt = [&](const std::string& label, int ret) {
    if (ret == MV_OK) {
      applied.push_back(label);
    } else {
      char buf[128];
      std::snprintf(buf, sizeof(buf), "%s unsupported or rejected (0x%x)", label.c_str(), ret);
      warnings.push_back(buf);
    }
  };

  const int wmax_reset_x = get_int(h, "WidthMax").cur;
  const int hmax_reset_y = get_int(h, "HeightMax").cur;

  if (req.reset) {
    attempt("ExposureAuto continuous", MV_CC_SetEnumValue(h, "ExposureAuto", 2));
    attempt("GainAuto continuous", MV_CC_SetEnumValue(h, "GainAuto", 2));
    attempt("ReverseX off", MV_CC_SetBoolValue(h, "ReverseX", false));
    attempt("ReverseY off", MV_CC_SetBoolValue(h, "ReverseY", false));
    MV_CC_SetIntValue(h, "OffsetX", 0);
    MV_CC_SetIntValue(h, "OffsetY", 0);
    if (wmax_reset_x > 0)
      attempt("Full-frame width", MV_CC_SetIntValue(h, "Width", wmax_reset_x));
    if (hmax_reset_y > 0)
      attempt("Full-frame height", MV_CC_SetIntValue(h, "Height", hmax_reset_y));
  } else {
    if (req.exposure_us > 0) {
      attempt("ExposureAuto off", MV_CC_SetEnumValue(h, "ExposureAuto", 0));
      attempt("ExposureTime",
              MV_CC_SetFloatValue(h, "ExposureTime", static_cast<float>(req.exposure_us)));
    }
    if (req.gain_db > 0) {
      attempt("GainAuto off", MV_CC_SetEnumValue(h, "GainAuto", 0));
      attempt("Gain", MV_CC_SetFloatValue(h, "Gain", static_cast<float>(req.gain_db)));
    }
    if (req.frame_rate > 0) {
      attempt("AcquisitionFrameRateEnable",
              MV_CC_SetBoolValue(h, "AcquisitionFrameRateEnable", true));
      attempt("AcquisitionFrameRate",
              MV_CC_SetFloatValue(h, "AcquisitionFrameRate", static_cast<float>(req.frame_rate)));
    }
    if (!req.pixel_format.empty()) {
      const unsigned int pv = pixfmt_value(req.pixel_format);
      if (pv != 0)
        attempt("PixelFormat " + req.pixel_format, MV_CC_SetEnumValue(h, "PixelFormat", pv));
    }

    int wmax = get_int(h, "WidthMax").cur;
    if (wmax <= 0) wmax = get_int(h, "Width").max;
    int hmax = get_int(h, "HeightMax").cur;
    if (hmax <= 0) hmax = get_int(h, "Height").max;
    bool have_roi = false;
    double rw = 0, rh = 0, rx = 0, ry = 0;
    if (req.full_frame && wmax > 0 && hmax > 0) {
      rw = wmax;
      rh = hmax;
      have_roi = true;
    } else if (req.crop_w > 0 && req.crop_h > 0 && wmax > 0 && hmax > 0) {
      rw = req.crop_w * wmax;
      rh = req.crop_h * hmax;
      rx = req.crop_x * wmax;
      ry = req.crop_y * hmax;
      have_roi = true;
    } else if (req.width > 0 && req.height > 0) {
      rw = req.width;
      rh = req.height;
      rx = req.offset_x;
      ry = req.offset_y;
      have_roi = true;
    }
    if (have_roi) {
      const int winc = get_int(h, "Width").inc;
      const int hinc = get_int(h, "Height").inc;
      MV_CC_SetIntValue(h, "OffsetX", 0);
      MV_CC_SetIntValue(h, "OffsetY", 0);
      attempt("ROI width",
              MV_CC_SetIntValue(h, "Width", snap(rw, winc, winc, wmax > 0 ? wmax : winc)));
      attempt("ROI height",
              MV_CC_SetIntValue(h, "Height", snap(rh, hinc, hinc, hmax > 0 ? hmax : hinc)));
      const IntMeta oxm = get_int(h, "OffsetX");
      const IntMeta oym = get_int(h, "OffsetY");
      attempt("ROI offset X", MV_CC_SetIntValue(h, "OffsetX", snap(rx, oxm.inc, 0, oxm.max)));
      attempt("ROI offset Y", MV_CC_SetIntValue(h, "OffsetY", snap(ry, oym.inc, 0, oym.max)));
    }

    attempt("ReverseX", MV_CC_SetBoolValue(h, "ReverseX", req.reverse_x));
    attempt("ReverseY", MV_CC_SetBoolValue(h, "ReverseY", req.reverse_y));
  }

  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "applied");
  json_builder_begin_array(b);
  for (const auto& s : applied) json_builder_add_string_value(b, s.c_str());
  json_builder_end_array(b);
  json_builder_set_member_name(b, "warnings");
  json_builder_begin_array(b);
  for (const auto& s : warnings) json_builder_add_string_value(b, s.c_str());
  json_builder_end_array(b);
  json_builder_end_object(b);
  JsonNode* data = json_builder_get_root(b);
  emit_mvs_result_ok(req.request_id, data);
  g_object_unref(b);
}

// Apply controls on the shared feed's existing camera handle. Geometry and
// pixel-format nodes are not writable while the camera is grabbing, so pause
// acquisition for those changes and restart it afterwards. appsrc notices the
// next frame dimensions and renegotiates its caps.
void run_live_apply(void* h, const Request& req) {
  std::vector<std::string> applied, warnings;
  auto attempt = [&](const std::string& label, int ret) {
    if (ret == MV_OK) applied.push_back(label);
    else {
      char buf[128];
      std::snprintf(buf, sizeof(buf), "%s unsupported or rejected (0x%x)", label.c_str(), ret);
      warnings.push_back(buf);
    }
  };
  const bool geometry_change = req.reset || req.full_frame ||
      (req.crop_w > 0 && req.crop_h > 0) || (req.width > 0 && req.height > 0) ||
      !req.pixel_format.empty();
  bool paused = false;
  if (geometry_change) {
    const int rc = MV_CC_StopGrabbing(h);
    if (rc == MV_OK) paused = true;
    else attempt("Pause acquisition for ROI", rc);
  }

  if (req.reset) {
    attempt("ExposureAuto continuous", MV_CC_SetEnumValue(h, "ExposureAuto", 2));
    attempt("GainAuto continuous", MV_CC_SetEnumValue(h, "GainAuto", 2));
    attempt("ReverseX off", MV_CC_SetBoolValue(h, "ReverseX", false));
    attempt("ReverseY off", MV_CC_SetBoolValue(h, "ReverseY", false));
    int wmax = get_int(h, "WidthMax").cur;
    if (wmax <= 0) wmax = get_int(h, "Width").max;
    int hmax = get_int(h, "HeightMax").cur;
    if (hmax <= 0) hmax = get_int(h, "Height").max;
    MV_CC_SetIntValue(h, "OffsetX", 0);
    MV_CC_SetIntValue(h, "OffsetY", 0);
    if (wmax > 0) attempt("Full-frame width", MV_CC_SetIntValue(h, "Width", wmax));
    if (hmax > 0) attempt("Full-frame height", MV_CC_SetIntValue(h, "Height", hmax));
  } else if (req.auto_config) {
    attempt("ExposureAuto continuous", MV_CC_SetEnumValue(h, "ExposureAuto", 2));
    attempt("GainAuto continuous", MV_CC_SetEnumValue(h, "GainAuto", 2));
  } else {
    if (req.exposure_us > 0) {
      attempt("ExposureAuto off", MV_CC_SetEnumValue(h, "ExposureAuto", 0));
      attempt("ExposureTime", MV_CC_SetFloatValue(h, "ExposureTime", static_cast<float>(req.exposure_us)));
    }
    attempt("GainAuto off", MV_CC_SetEnumValue(h, "GainAuto", 0));
    attempt("Gain", MV_CC_SetFloatValue(h, "Gain", static_cast<float>(std::max(0.0, req.gain_db))));

    if (req.frame_rate > 0) {
      attempt("AcquisitionFrameRateEnable", MV_CC_SetBoolValue(h, "AcquisitionFrameRateEnable", true));
      attempt("AcquisitionFrameRate", MV_CC_SetFloatValue(h, "AcquisitionFrameRate", static_cast<float>(req.frame_rate)));
    }
    if (!req.pixel_format.empty()) {
      const unsigned int pv = pixfmt_value(req.pixel_format);
      if (pv != 0) attempt("PixelFormat " + req.pixel_format, MV_CC_SetEnumValue(h, "PixelFormat", pv));
    }

    int wmax = get_int(h, "WidthMax").cur;
    if (wmax <= 0) wmax = get_int(h, "Width").max;
    int hmax = get_int(h, "HeightMax").cur;
    if (hmax <= 0) hmax = get_int(h, "Height").max;
    bool have_roi = false;
    double rw = 0, rh = 0, rx = 0, ry = 0;
    if (req.full_frame && wmax > 0 && hmax > 0) {
      rw = wmax; rh = hmax; have_roi = true;
    } else if (req.crop_w > 0 && req.crop_h > 0 && wmax > 0 && hmax > 0) {
      rw = req.crop_w * wmax; rh = req.crop_h * hmax;
      rx = req.crop_x * wmax; ry = req.crop_y * hmax; have_roi = true;
    } else if (req.width > 0 && req.height > 0) {
      rw = req.width; rh = req.height; rx = req.offset_x; ry = req.offset_y; have_roi = true;
    }
    if (have_roi) {
      const int winc = get_int(h, "Width").inc;
      const int hinc = get_int(h, "Height").inc;
      MV_CC_SetIntValue(h, "OffsetX", 0);
      MV_CC_SetIntValue(h, "OffsetY", 0);
      attempt("ROI width", MV_CC_SetIntValue(h, "Width", snap(rw, winc, winc, wmax)));
      attempt("ROI height", MV_CC_SetIntValue(h, "Height", snap(rh, hinc, hinc, hmax)));
      const IntMeta oxm = get_int(h, "OffsetX");
      const IntMeta oym = get_int(h, "OffsetY");
      attempt("ROI offset X", MV_CC_SetIntValue(h, "OffsetX", snap(rx, oxm.inc, 0, oxm.max)));
      attempt("ROI offset Y", MV_CC_SetIntValue(h, "OffsetY", snap(ry, oym.inc, 0, oym.max)));
    }
    attempt("ReverseX", MV_CC_SetBoolValue(h, "ReverseX", req.reverse_x));
    attempt("ReverseY", MV_CC_SetBoolValue(h, "ReverseY", req.reverse_y));
  }

  if (paused) {
    attempt("Resume acquisition", MV_CC_StartGrabbing(h));
  }
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "applied"); json_builder_begin_array(b);
  for (const auto& s : applied) json_builder_add_string_value(b, s.c_str());
  json_builder_end_array(b);
  json_builder_set_member_name(b, "warnings"); json_builder_begin_array(b);
  for (const auto& s : warnings) json_builder_add_string_value(b, s.c_str());
  json_builder_end_array(b); json_builder_end_object(b);
  emit_mvs_result_ok(req.request_id, json_builder_get_root(b));
  g_object_unref(b);
}

void run_live_apply_open(const Request& req) {
  Handle cam;
  std::string err;
  if (open_matching(cam, req.serial_number, req.device_ip, err) != 0) {
    emit_mvs_error(req.request_id, err);
    return;
  }
  run_live_apply(cam.h, req);
}

void run_live_read(void* h, const Request& req) {
  JsonBuilder* b = json_builder_new();
  json_builder_begin_object(b);
  json_builder_set_member_name(b, "exposure_us");
  json_builder_add_double_value(b, get_float(h, "ExposureTime"));
  json_builder_set_member_name(b, "gain_db");
  json_builder_add_double_value(b, get_float(h, "Gain"));
  json_builder_set_member_name(b, "frame_rate");
  json_builder_add_double_value(b, get_float(h, "AcquisitionFrameRate"));
  json_builder_set_member_name(b, "pixel_format");
  const std::string pixfmt = pixfmt_name(get_enum(h, "PixelFormat"));
  json_builder_add_string_value(b, pixfmt.c_str());
  json_builder_set_member_name(b, "trigger_mode_value");
  json_builder_add_int_value(b, static_cast<gint64>(get_enum(h, "TriggerMode")));
  json_builder_set_member_name(b, "trigger_source_value");
  json_builder_add_int_value(b, static_cast<gint64>(get_enum(h, "TriggerSource")));
  json_builder_set_member_name(b, "acquisition_frame_rate_enabled");
  json_builder_add_boolean_value(b, get_bool(h, "AcquisitionFrameRateEnable"));
  int wmax = get_int(h, "WidthMax").cur;
  int hmax = get_int(h, "HeightMax").cur;
  json_builder_set_member_name(b, "width_max");
  json_builder_add_int_value(b, wmax);
  json_builder_set_member_name(b, "height_max");
  json_builder_add_int_value(b, hmax);
  json_builder_end_object(b);
  emit_mvs_result_ok(req.request_id, json_builder_get_root(b));
  g_object_unref(b);
}

void run_live_read_open(const Request& req) {
  Handle cam; std::string err;
  if (open_matching(cam, req.serial_number, req.device_ip, err) != 0) { emit_mvs_error(req.request_id, err); return; }
  run_live_read(cam.h, req);
}

// One worker thread owns the camera. Every SDK call is serialised through it,
// so only one MV_CC_OpenDevice(MV_ACCESS_Exclusive) is ever in flight — and a
// live preview grab and a config apply can never race for the handle. When a
// preview is active the thread runs the grab loop and queued discover jobs
// wait; apply/read are rejected outright ("stop Live preview first").
class Worker {
 public:
  void start() { thread_ = std::thread([this] { loop(); }); }
  void stop() {
    {
      std::lock_guard<std::mutex> lk(m_);
      stop_ = true;
      preview_run_ = false;
    }
    cv_.notify_all();
    if (thread_.joinable()) thread_.join();
  }
  void submit(Request req) {
    {
      std::lock_guard<std::mutex> lk(m_);
      queue_.push_back(std::move(req));
    }
    cv_.notify_one();
  }

  // start_preview_feed / stop_preview_feed are called from the GLib main loop
  // (build_mvs_preview_session / teardown_preview). stop blocks until the grab
  // thread has released the camera and dropped its appsrc ref, so the caller
  // can then safely NULL and remove the appsrc element.
  void start_preview_feed(GstElement* appsrc, const Request& id, const std::string& session_id) {
    {
      std::lock_guard<std::mutex> lk(feed_mtx_);
      if (feed_appsrc_) gst_object_unref(feed_appsrc_);
      feed_appsrc_ = GST_ELEMENT(gst_object_ref(appsrc));
      feed_id_ = id;
      feed_session_ = session_id;
      feed_w_ = feed_h_ = 0;
      feed_logged_push_ = false;
    }
    {
      std::lock_guard<std::mutex> lk(m_);
      preview_run_ = true;
      preview_released_ = false;
    }
    cv_.notify_all();
  }
  void stop_preview_feed() {
    {
      std::lock_guard<std::mutex> lk(m_);
      if (!preview_run_) {
        // Never started (or already stopped) — still drop any appsrc ref.
        std::lock_guard<std::mutex> flk(feed_mtx_);
        if (feed_appsrc_) {
          gst_object_unref(feed_appsrc_);
          feed_appsrc_ = nullptr;
        }
        return;
      }
      preview_run_ = false;
    }
    cv_.notify_all();
    {
      std::unique_lock<std::mutex> lk(m_);
      released_cv_.wait_for(lk, std::chrono::seconds(3), [this] { return preview_released_; });
    }
    std::lock_guard<std::mutex> flk(feed_mtx_);
    if (feed_appsrc_) {
      gst_object_unref(feed_appsrc_);
      feed_appsrc_ = nullptr;
    }
  }

 private:
  // The rate the camera is actually delivering, as it reports it. Encoders
  // budget bits per frame from the caps framerate, so declaring a nominal rate
  // (it used to be a fixed 15) made a 50 fps camera's preview stream ~3x its
  // configured bitrate and labelled it with an H.264 level too low for its
  // real frame rate.
  static double camera_frame_rate(void* h) {
    double fps = get_float(h, "ResultingFrameRate");
    if (fps <= 0.0) fps = get_float(h, "AcquisitionFrameRate");
    return fps;
  }

  // Declares `fps` on the feed caps; appsrc do-timestamp still stamps each
  // frame with its real arrival time. Caller holds feed_mtx_.
  void set_feed_caps(double fps, const char* origin) {
    gint num = 0, den = 1;
    if (fps > 0.0) gst_util_double_to_fraction(std::round(fps * 100.0) / 100.0, &num, &den);
    if (num <= 0) {
      // x264enc refuses 0/1; this only applies until the measured rate below
      // replaces it.
      num = 15;
      den = 1;
    }
    GstCaps* caps = gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING, "BGR", "width",
                                        G_TYPE_INT, feed_w_, "height", G_TYPE_INT, feed_h_,
                                        "framerate", GST_TYPE_FRACTION, num, den,
                                        "pixel-aspect-ratio", GST_TYPE_FRACTION, 1, 1, nullptr);
    gst_app_src_set_caps(GST_APP_SRC(feed_appsrc_), caps);
    gst_caps_unref(caps);
    feed_fps_ = static_cast<double>(num) / den;
    rate_window_start_us_ = 0;
    rate_window_frames_ = 0;
    log_line("mvs", "preview feed " + std::to_string(feed_w_) + "x" + std::to_string(feed_h_) +
                        " at " + std::to_string(feed_fps_) + " fps (" + origin + ")");
  }

  // Keeps the declared rate honest: the camera's reported rate can read 0 or
  // its configured maximum right after acquisition starts, and bandwidth or
  // exposure can change what it actually delivers. Over each 2 s window, a
  // measured rate more than 20% off the declared one replaces it. Caller holds
  // feed_mtx_.
  void correct_feed_rate(gint64 now_us) {
    if (rate_window_start_us_ == 0) {
      rate_window_start_us_ = now_us;
      rate_window_frames_ = 0;
      return;
    }
    ++rate_window_frames_;
    const gint64 elapsed = now_us - rate_window_start_us_;
    if (elapsed < 2000000) return;
    const double measured = rate_window_frames_ * 1e6 / static_cast<double>(elapsed);
    rate_window_start_us_ = now_us;
    rate_window_frames_ = 0;
    if (measured > 0.0 && std::abs(measured - feed_fps_) > 0.2 * feed_fps_) {
      set_feed_caps(measured, "measured");
    }
  }

  bool preview_running() {
    std::lock_guard<std::mutex> lk(m_);
    return preview_run_;
  }

  // Opens + starts grabbing the feed camera. Returns nullptr and sets `err` on
  // failure. Caller owns the returned handle.
  void* open_feed_camera(std::string& err) {
    Request id;
    {
      std::lock_guard<std::mutex> lk(feed_mtx_);
      id = feed_id_;
    }
    Handle tmp;
    if (open_matching(tmp, id.serial_number, id.device_ip, err) != 0) return nullptr;
    void* h = tmp.h;
    tmp.h = nullptr;  // take ownership; ~Handle must not close it
    // Apply the persisted image settings to the same exclusive handle that
    // owns shared ingest. Previously add_camera forwarded only identity and
    // pixel format, so the feed silently used the camera's factory frame rate.
    if (id.exposure_us > 0) {
      MV_CC_SetEnumValue(h, "ExposureAuto", 0);
      MV_CC_SetFloatValue(h, "ExposureTime", static_cast<float>(id.exposure_us));
    }
    if (id.gain_db > 0) {
      MV_CC_SetEnumValue(h, "GainAuto", 0);
      MV_CC_SetFloatValue(h, "Gain", static_cast<float>(id.gain_db));
    }
    if (id.frame_rate > 0) {
      MV_CC_SetBoolValue(h, "AcquisitionFrameRateEnable", true);
      MV_CC_SetFloatValue(h, "AcquisitionFrameRate", static_cast<float>(id.frame_rate));
    }
    if (MV_CC_StartGrabbing(h) != MV_OK) {
      MV_CC_CloseDevice(h);
      MV_CC_DestroyHandle(h);
      err = "start grabbing failed";
      return nullptr;
    }
    log_line("mvs", "preview feed camera opened, grabbing frames");
    return h;
  }

  void close_feed_camera(void* h) {
    if (!h) return;
    MV_CC_StopGrabbing(h);
    MV_CC_CloseDevice(h);
    MV_CC_DestroyHandle(h);
  }

  // Samples ~4k pixels of the converted frame so a black preview can be traced
  // to the camera (dark exposure, lost GigE packets) or to the pipeline after
  // it. Logs counts only, never pixel data.
  void record_frame_quality(void* h, const std::vector<unsigned char>& bgr,
                            unsigned int lost_packets, gint64 now) {
    const size_t pixels = bgr.size() / 3;
    const size_t step = std::max<size_t>(1, pixels / 4096);
    double sum = 0.0;
    size_t n = 0;
    for (size_t p = 0; p < pixels; p += step, ++n)
      sum += 0.114 * bgr[p * 3] + 0.587 * bgr[p * 3 + 1] + 0.299 * bgr[p * 3 + 2];
    const double luma = n ? sum / n : 0.0;
    if (!quality_since_) quality_since_ = now;
    ++quality_frames_;
    if (luma < 8.0) ++quality_dark_;
    if (lost_packets) {
      ++quality_lost_frames_;
      quality_lost_packets_ += lost_packets;
    }
    quality_min_luma_ = std::min(quality_min_luma_, luma);
    quality_max_luma_ = std::max(quality_max_luma_, luma);
    if (now - quality_since_ < 60000000) return;
    log_line("mvs", "frame-quality frames=" + std::to_string(quality_frames_) +
                        " dark=" + std::to_string(quality_dark_) +
                        " lost_frames=" + std::to_string(quality_lost_frames_) +
                        " lost_packets=" + std::to_string(quality_lost_packets_) +
                        " luma_min=" + std::to_string(static_cast<int>(quality_min_luma_)) +
                        " luma_max=" + std::to_string(static_cast<int>(quality_max_luma_)) +
                        " exposure_us=" + std::to_string(static_cast<int>(get_float(h, "ExposureTime"))) +
                        " gain_db=" + std::to_string(get_float(h, "Gain")) +
                        " fps=" + std::to_string(feed_fps_));
    quality_since_ = now;
    quality_frames_ = quality_dark_ = quality_lost_frames_ = quality_lost_packets_ = 0;
    quality_min_luma_ = 255.0;
    quality_max_luma_ = 0.0;
  }

  // Grabs one frame, converts to BGR, and pushes it into the appsrc. Return the
  // SDK status so the owner can distinguish a normal frame from a disconnected
  // or stale handle. Some MVS errors return immediately instead of honoring the
  // 200 ms timeout; blindly retrying those used an entire CPU core forever.
  int grab_and_push(void* h) {
    const gint64 started = g_get_monotonic_time();
    MV_FRAME_OUT frame;
    std::memset(&frame, 0, sizeof(frame));
    const int grab_rc = MV_CC_GetImageBuffer(h, &frame, 200);
    const gint64 grabbed = g_get_monotonic_time();
    if (grab_rc != MV_OK) return grab_rc;
    const int w = frame.stFrameInfo.nWidth;
    const int hgt = frame.stFrameInfo.nHeight;
    if (w <= 0 || hgt <= 0) {
      MV_CC_FreeImageBuffer(h, &frame);
      return MV_OK;
    }
    std::vector<unsigned char> bgr(static_cast<size_t>(w) * hgt * 3);
    MV_CC_PIXEL_CONVERT_PARAM cvt;
    std::memset(&cvt, 0, sizeof(cvt));
    cvt.nWidth = static_cast<unsigned short>(w);
    cvt.nHeight = static_cast<unsigned short>(hgt);
    cvt.pSrcData = frame.pBufAddr;
    cvt.nSrcDataLen = frame.stFrameInfo.nFrameLen;
    cvt.enSrcPixelType = frame.stFrameInfo.enPixelType;
    cvt.enDstPixelType = PixelType_Gvsp_BGR8_Packed;
    cvt.pDstBuffer = bgr.data();
    cvt.nDstBufferSize = static_cast<unsigned int>(bgr.size());
    const int rc = MV_CC_ConvertPixelType(h, &cvt);
    const gint64 converted = g_get_monotonic_time();
    const unsigned int lost_packets = frame.stFrameInfo.nLostPacket;
    MV_CC_FreeImageBuffer(h, &frame);
    // Reject a short/oversized conversion before padding reads every row or
    // gst_buffer_fill copies the SDK-reported length from our host allocation.
    if (rc != MV_OK || cvt.nDstLen != bgr.size()) return rc != MV_OK ? rc : -1;
    record_frame_quality(h, bgr, lost_packets, grabbed);

    // DeepStream's NvBufSurfTransform — used by nvstreammux to scale into the
    // batch and by nvinfer to scale into the network input — rejects a surface
    // whose luma width or height is not a multiple of 16. The RTSP path never
    // trips this because nvv4l2decoder always emits 16-aligned surfaces, but a
    // directly-attached GigE camera cropped to an arbitrary AOI (e.g. 2124x844,
    // both multiples of 4 but not of 16) makes nvinfer abort the whole branch
    // with "Buffer conversion failed" and then a CUDA 700 that takes the
    // process down. Pad the frame with black on the right and bottom up to the
    // next multiple of 16 and advertise the padded size downstream. The real
    // pixels stay 1:1 at the top-left, so detection coordinates still map
    // straight onto the operator's crop and the black margin yields nothing.
    auto round_up_16 = [](int v) { return (v + 15) & ~15; };
    const int pw = round_up_16(w);
    const int ph = round_up_16(hgt);
    const unsigned char* push_data = bgr.data();
    unsigned int push_len = cvt.nDstLen;
    std::vector<unsigned char> padded;
    if (pw != w || ph != hgt) {
      padded.assign(static_cast<size_t>(pw) * ph * 3, 0);
      const size_t src_stride = static_cast<size_t>(w) * 3;
      const size_t dst_stride = static_cast<size_t>(pw) * 3;
      for (int row = 0; row < hgt; ++row)
        std::memcpy(padded.data() + row * dst_stride, bgr.data() + row * src_stride, src_stride);
      push_data = padded.data();
      push_len = static_cast<unsigned int>(padded.size());
    }

    std::lock_guard<std::mutex> lk(feed_mtx_);
    if (!feed_appsrc_) return MV_OK;
    if (pw != feed_w_ || ph != feed_h_) {
      feed_w_ = pw;
      feed_h_ = ph;
      set_feed_caps(camera_frame_rate(h), "camera");
    } else {
      correct_feed_rate(grabbed);
    }
    GstBuffer* buf = gst_buffer_new_allocate(nullptr, push_len, nullptr);
    gst_buffer_fill(buf, 0, push_data, push_len);
    const GstFlowReturn fr = gst_app_src_push_buffer(GST_APP_SRC(feed_appsrc_), buf);  // takes buf
    if (g_getenv("EDGE_MEDIA_DIAGNOSTICS")) {
      const gint64 finished = g_get_monotonic_time();
      if (!measure_since_) measure_since_ = started;
      ++measure_frames_;
      measure_grab_us_ += grabbed - started;
      measure_convert_us_ += converted - grabbed;
      measure_push_us_ += finished - converted;
      if (finished - measure_since_ >= 5000000) {
        log_line("mvs", "media-timing delivered_fps=" +
            std::to_string(measure_frames_ * 1e6 / (finished - measure_since_)) +
            " grab_ms=" + std::to_string(measure_grab_us_ / (1000.0 * measure_frames_)) +
            " convert_ms=" + std::to_string(measure_convert_us_ / (1000.0 * measure_frames_)) +
            " pad_push_ms=" + std::to_string(measure_push_us_ / (1000.0 * measure_frames_)));
        measure_since_ = finished;
        measure_frames_ = measure_grab_us_ = measure_convert_us_ = measure_push_us_ = 0;
      }
    }
    if (!feed_logged_push_) {
      feed_logged_push_ = true;
      log_line("mvs", "preview first frame pushed " + std::to_string(w) + "x" + std::to_string(hgt) +
                          (pw != w || ph != hgt
                               ? " padded to " + std::to_string(pw) + "x" + std::to_string(ph)
                               : "") +
                          " flow=" + std::to_string(static_cast<int>(fr)));
    }
    return fr == GST_FLOW_OK ? MV_OK : -2;
  }

  void loop() {
    MV_CC_Initialize();
    void* cam = nullptr;
    int consecutive_grab_failures = 0;
    for (;;) {
      Request job;
      bool have_job = false;
      bool want_preview = false;
      {
        std::unique_lock<std::mutex> lk(m_);
        if (!preview_run_) {
          cv_.wait_for(lk, std::chrono::milliseconds(200),
                       [this] { return stop_ || !queue_.empty() || preview_run_; });
        }
        if (stop_ && queue_.empty() && !preview_run_) break;
        want_preview = preview_run_;
        if (!queue_.empty() && (!want_preview || queue_.front().op == "live_apply" || queue_.front().op == "live_read")) {
          job = std::move(queue_.front());
          queue_.pop_front();
          have_job = true;
        }
      }

      if (want_preview) {
        if (!cam) {
          std::string err;
          cam = open_feed_camera(err);
          if (!cam) {
            std::string session;
            {
              std::lock_guard<std::mutex> lk(feed_mtx_);
              session = feed_session_;
            }
            emit_preview_state(session, "failed", err);
            log_line("mvs", "camera open failed; retrying in 2s: " + err);
            // Do not spin when Exclusive access is temporarily retained by a
            // killed process or the camera is rebooting. A later retry lets the
            // shared ingest recover without restarting edge-agent.
            std::unique_lock<std::mutex> lk(m_);
            cv_.wait_for(lk, std::chrono::seconds(2),
                         [this] { return stop_ || !preview_run_; });
            continue;
          }
          consecutive_grab_failures = 0;
        }
        if (cam && have_job && job.op == "live_apply") run_live_apply(cam, job);
        if (cam && have_job && job.op == "live_read") run_live_read(cam, job);
        if (cam) {
          const int rc = grab_and_push(cam);
          if (rc == MV_OK) {
            consecutive_grab_failures = 0;
          } else if (++consecutive_grab_failures >= 10) {
            std::ostringstream message;
            message << "frame grab repeatedly failed rc=0x" << std::hex
                    << static_cast<unsigned int>(rc) << "; reopening camera";
            log_line("mvs", message.str());
            close_feed_camera(cam);
            cam = nullptr;
            consecutive_grab_failures = 0;
            std::unique_lock<std::mutex> lk(m_);
            cv_.wait_for(lk, std::chrono::seconds(1),
                         [this] { return stop_ || !preview_run_; });
          } else {
            // Error paths in the SDK can return immediately. Bound retry CPU
            // even before the reconnect threshold is reached.
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
          }
        }
        continue;
      }

      // Preview not wanted: release the camera if we hold it and let a waiting
      // stop_preview_feed() return.
      if (cam) {
        close_feed_camera(cam);
        cam = nullptr;
      }
      {
        std::lock_guard<std::mutex> lk(m_);
        preview_released_ = true;
      }
      released_cv_.notify_all();

      if (have_job) {
        if (job.op == "discover") {
          run_discover(job.request_id);
        } else if (job.op == "read") {
          run_read(job);
        } else if (job.op == "apply") {
          run_apply(job);
        } else if (job.op == "live_apply") {
          run_live_apply_open(job);
        } else if (job.op == "live_read") {
          run_live_read_open(job);
        } else {
          emit_mvs_error(job.request_id, "unknown mvs op: " + job.op);
        }
      }
    }
    close_feed_camera(cam);
    MV_CC_Finalize();
  }

  std::thread thread_;
  std::mutex m_;
  std::condition_variable cv_;
  std::condition_variable released_cv_;
  std::deque<Request> queue_;
  bool stop_{false};
  bool preview_run_{false};
  bool preview_released_{true};

  std::mutex feed_mtx_;
  GstElement* feed_appsrc_{nullptr};
  Request feed_id_;
  std::string feed_session_;
  int feed_w_{0};
  int feed_h_{0};
  double feed_fps_{0.0};
  gint64 rate_window_start_us_{0};
  int rate_window_frames_{0};
  bool feed_logged_push_{false};
  // Owned exclusively by the MVS worker thread; diagnostics contain no media.
  gint64 measure_since_{}, measure_frames_{}, measure_grab_us_{}, measure_convert_us_{}, measure_push_us_{};
  // Camera-side frame quality (brightness + GigE packet loss), logged every 60 s.
  gint64 quality_since_{}, quality_frames_{}, quality_dark_{}, quality_lost_frames_{},
      quality_lost_packets_{};
  double quality_min_luma_{255.0}, quality_max_luma_{0.0};

 public:
  // Reject check used from handle_mvs (main loop) — apply/read must not run
  // while a preview holds the camera.
  bool preview_active() { return preview_running(); }
};

Worker g_worker;

}  // namespace mvs
#endif  // HAVE_MVS

void mvs_stop_preview_feed() {
#ifdef HAVE_MVS
  mvs::g_worker.stop_preview_feed();
#endif
}

bool build_mvs_ingest_source(Manager& manager, CameraSource& source, JsonObject*) {
#ifndef HAVE_MVS
  (void)manager;
  source.last_error = "MVS SDK not built in";
  return false;
#else
  // The SDK worker currently owns one exclusive camera handle. Rejecting a
  // second MVS source is deterministic and avoids silently stealing the first
  // camera's feed; RTSP sources remain unlimited by this constraint.
  for (const auto& [key, candidate] : manager.sources) {
    if (key != source.spec.camera_key && candidate->spec.source_kind == "mvs" &&
        candidate->mvs_appsrc) {
      source.last_error = "only one MVS ingest source is supported per Edge";
      log_line(source.spec.camera_key, source.last_error);
      return false;
    }
  }

  const std::string name = "mvs-ingest-" + std::to_string(source.spec.source_id);
  GstElement* appsrc = gst_element_factory_make("appsrc", (name + "-src").c_str());
  GstElement* queue = gst_element_factory_make("queue", (name + "-queue").c_str());
  GstElement* cpu_convert = gst_element_factory_make("videoconvert", (name + "-cpu-convert").c_str());
  GstElement* cpu_caps = gst_element_factory_make("capsfilter", (name + "-cpu-caps").c_str());
  GstElement* nv_convert = gst_element_factory_make("nvvideoconvert", (name + "-nv-convert").c_str());
  GstElement* nv_caps = gst_element_factory_make("capsfilter", (name + "-nv-caps").c_str());
  GstElement* tee = gst_element_factory_make("tee", (name + "-nvmm-tee").c_str());
  GstElement* all[] = {appsrc, queue, cpu_convert, cpu_caps, nv_convert, nv_caps, tee};
  for (GstElement* element : all) {
    if (!element) {
      log_line(source.spec.camera_key, "missing MVS ingest GStreamer elements");
      for (GstElement* owned : all) if (owned) gst_object_unref(owned);
      return false;
    }
  }

  g_object_set(appsrc, "is-live", TRUE, "format", GST_FORMAT_TIME, "do-timestamp", TRUE,
               "block", FALSE, "max-buffers", static_cast<guint64>(2), nullptr);
  if (g_object_class_find_property(G_OBJECT_GET_CLASS(appsrc), "leaky-type"))
    g_object_set(appsrc, "leaky-type", 2 /* downstream */, nullptr);
  g_object_set(queue, "leaky", 2, "max-size-buffers", 2,
               "max-size-bytes", 0, "max-size-time", static_cast<guint64>(0), nullptr);
  g_object_set(tee, "allow-not-linked", TRUE, nullptr);
  use_gpu_for_upload(nv_convert);  // see compute_hw.ipp

  GstCaps* host = gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING, "BGRx", nullptr);
  g_object_set(cpu_caps, "caps", host, nullptr);
  gst_caps_unref(host);
  GstCaps* nvmm = gst_caps_new_simple("video/x-raw", "format", G_TYPE_STRING, "NV12", nullptr);
  gst_caps_set_features(nvmm, 0, gst_caps_features_new("memory:NVMM", nullptr));
  g_object_set(nv_caps, "caps", nvmm, nullptr);
  gst_caps_unref(nvmm);

  gst_bin_add_many(GST_BIN(manager.pipeline), appsrc, queue, cpu_convert, cpu_caps,
                   nv_convert, nv_caps, tee, nullptr);
  if (!gst_element_link_many(appsrc, queue, cpu_convert, cpu_caps, nv_convert, nv_caps, tee, nullptr)) {
    log_line(source.spec.camera_key, "failed to link MVS raw -> NVMM ingest chain");
    for (GstElement* element : all) {
      gst_element_set_state(element, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), element);
    }
    return false;
  }
  for (GstElement* element : all) gst_element_sync_state_with_parent(element);

  source.mvs_appsrc = appsrc;
  source.mvs_queue = queue;
  source.mvs_cpu_convert = cpu_convert;
  source.mvs_nv_convert = nv_convert;
  source.mvs_caps = nv_caps;
  source.nvmm_tee = tee;
  source.codec = "raw";
  source.decode_codec = "raw";
  source.state = SourceState::Streaming;
  source.streaming_since_us = g_get_monotonic_time();

  // Keep the otherwise-unreferenced host capsfilter reachable for teardown.
  g_object_set_data(G_OBJECT(appsrc), "mvs-cpu-caps", cpu_caps);
  GstPad* appsrc_out = gst_element_get_static_pad(appsrc, "src");
  gst_pad_add_probe(appsrc_out, GST_PAD_PROBE_TYPE_BUFFER, monitor_probe, &source, nullptr);
  gst_object_unref(appsrc_out);
  GstPad* nv_out = gst_element_get_static_pad(nv_convert, "src");
  gst_pad_add_probe(nv_out, GST_PAD_PROBE_TYPE_BUFFER, decode_probe, &source, nullptr);
  gst_object_unref(nv_out);

  mvs::Request id;
  id.serial_number = source.spec.serial_number;
  id.device_ip = source.spec.device_ip;
  id.pixel_format = source.spec.pixel_format;
  id.exposure_us = source.spec.exposure_us;
  id.gain_db = source.spec.gain_db;
  id.frame_rate = source.spec.frame_rate;
  mvs::g_worker.start_preview_feed(appsrc, id, source.spec.camera_key);
  emit_state(source, "");
  log_line(source.spec.camera_key, "MVS raw source attached to shared NVMM ingest");
  attach_pending_legs(manager, source);
  return true;
#endif
}

void teardown_mvs_ingest_source(Manager& manager, CameraSource& source) {
  if (!source.mvs_appsrc) return;
  stop_host_snapshots(source);  // holds refs to appsrc buffers and a probe on its pad
  mvs_stop_preview_feed();
  GstElement* cpu_caps = GST_ELEMENT(g_object_get_data(G_OBJECT(source.mvs_appsrc), "mvs-cpu-caps"));
  for (GstElement* element : {source.nvmm_tee, source.mvs_caps, source.mvs_nv_convert,
                              cpu_caps, source.mvs_cpu_convert, source.mvs_queue,
                              source.mvs_appsrc}) {
    if (!element) continue;
    gst_element_set_state(element, GST_STATE_NULL);
    gst_bin_remove(GST_BIN(manager.pipeline), element);
  }
  source.nvmm_tee = nullptr;
  source.mvs_caps = source.mvs_nv_convert = source.mvs_cpu_convert = nullptr;
  source.mvs_queue = source.mvs_appsrc = nullptr;
  source.codec.clear();
  source.decode_codec.clear();
  log_line(source.spec.camera_key, "MVS raw source stopped");
}

// build_mvs_preview_session builds a standalone WebRTC leg fed by the MVS grab
// thread, for a directly-attached GigE camera that is not in the ingest
// topology:
//
//   appsrc(BGR) -> queue -> videoconvert -> x264enc -> h264parse
//               -> rtph264pay -> capsfilter -> webrtcbin
//
// Media goes Edge -> browser directly, like the RTSP preview path; only the
// SDP/ICE signalling is relayed by the Agent.
bool build_mvs_preview_session(Manager& manager, JsonObject* obj, PreviewSession& session) {
#ifndef HAVE_MVS
  (void)manager;
  (void)obj;
  emit_preview_state(session.session_id, "failed", "MVS SDK not built in");
  return false;
#else
  mvs::Request id;
  id.serial_number = json_string_member(obj, "serial_number");
  id.device_ip = json_string_member(obj, "device_ip");
  if (id.serial_number.empty() || id.device_ip.empty()) {
    emit_preview_state(session.session_id, "failed", "GigE camera serial number and IP are required");
    return false;
  }

  const std::string name = "mvs-preview-" + session.session_id;
  GstElement* appsrc = gst_element_factory_make("appsrc", (name + "-src").c_str());
  GstElement* queue = gst_element_factory_make("queue", (name + "-queue").c_str());
  GstElement* convert = gst_element_factory_make("videoconvert", (name + "-convert").c_str());
  GstElement* scale = gst_element_factory_make("videoscale", (name + "-scale").c_str());
  GstElement* scaps = gst_element_factory_make("capsfilter", (name + "-scaps").c_str());
  GstElement* enc = gst_element_factory_make("x264enc", (name + "-enc").c_str());
  GstElement* parse = gst_element_factory_make("h264parse", (name + "-parse").c_str());
  GstElement* pay = gst_element_factory_make("rtph264pay", (name + "-pay").c_str());
  GstElement* caps = gst_element_factory_make("capsfilter", (name + "-caps").c_str());
  GstElement* webrtc = gst_element_factory_make("webrtcbin", (name + "-webrtc").c_str());
  GstElement* all[] = {appsrc, queue, convert, scale, scaps, enc, parse, pay, caps, webrtc};
  for (GstElement* e : all) {
    if (e) continue;
    log_line(session.camera_key, "missing GStreamer elements for MVS preview");
    for (GstElement* x : all)
      if (x) gst_object_unref(x);
    emit_preview_state(session.session_id, "failed", "preview elements unavailable on this device");
    return false;
  }

  g_object_set(appsrc, "is-live", TRUE, "format", GST_FORMAT_TIME, "do-timestamp", TRUE,
               "max-buffers", static_cast<guint64>(4), "block", FALSE, nullptr);
  if (g_object_class_find_property(G_OBJECT_GET_CLASS(appsrc), "leaky-type"))
    g_object_set(appsrc, "leaky-type", 2 /* downstream */, nullptr);
  g_object_set(queue, "leaky", 2, "max-size-buffers", kPreviewQueueBuffers, "max-size-bytes", 0,
               "max-size-time", static_cast<guint64>(0), nullptr);
  // Fixed 1280x720 I420: x264enc runs on the CPU here (no NVENC on this
  // target) and a 5 MP sensor frame would swamp it; the fixed even size also
  // pins the encoder to 4:2:0 (webrtcbin / browsers reject H.264 4:4:4, which
  // videoconvert would otherwise pick coming from BGR). add-borders letterboxes
  // any sensor aspect ratio into the box without distortion.
  g_object_set(scale, "add-borders", TRUE, nullptr);
  {
    GstCaps* sc = gst_caps_from_string(
        "video/x-raw,format=I420,width=1280,height=720,pixel-aspect-ratio=(fraction)1/1");
    g_object_set(scaps, "caps", sc, nullptr);
    gst_caps_unref(sc);
  }
  // zerolatency + ultrafast: this is a config-panel preview, not an archive.
  g_object_set(enc, "tune", 0x00000004, "speed-preset", 1, "key-int-max", 30, "bitrate", 2000,
               "bframes", 0, nullptr);
  g_object_set(parse, "config-interval", -1, nullptr);
  g_object_set(pay, "config-interval", -1, "pt", 96, "aggregate-mode", 2, nullptr);

  GstCaps* rtp_caps = gst_caps_from_string(
      "application/x-rtp,media=video,encoding-name=H264,payload=96,clock-rate=90000,"
      "packetization-mode=(string)1");
  g_object_set(caps, "caps", rtp_caps, nullptr);
  g_object_set(webrtc, "bundle-policy", 3 /* max-bundle */, "latency", 40, nullptr);

  gst_bin_add_many(GST_BIN(manager.pipeline), appsrc, queue, convert, scale, scaps, enc, parse, pay,
                   caps, webrtc, nullptr);

  auto fail = [&](const char* why) {
    gst_caps_unref(rtp_caps);
    for (GstElement* e : all) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    emit_preview_state(session.session_id, "failed", why);
    return false;
  };

  if (!gst_element_link_many(appsrc, queue, convert, scale, scaps, enc, parse, pay, caps, nullptr))
    return fail("MVS preview leg could not be linked");

  GstPad* webrtc_sink = gst_element_request_pad(
      webrtc, gst_element_class_get_pad_template(GST_ELEMENT_GET_CLASS(webrtc), "sink_%u"), "sink_0",
      rtp_caps);
  gst_caps_unref(rtp_caps);
  GstPad* caps_src = gst_element_get_static_pad(caps, "src");
  const bool webrtc_linked =
      webrtc_sink && gst_pad_link(caps_src, webrtc_sink) == GST_PAD_LINK_OK;
  gst_object_unref(caps_src);
  if (webrtc_sink) gst_object_unref(webrtc_sink);
  if (!webrtc_linked) {
    for (GstElement* e : all) {
      gst_element_set_state(e, GST_STATE_NULL);
      gst_bin_remove(GST_BIN(manager.pipeline), e);
    }
    emit_preview_state(session.session_id, "failed", "webrtcbin refused the media pad");
    return false;
  }

  g_signal_connect_data(webrtc, "on-negotiation-needed", G_CALLBACK(preview_on_negotiation_needed),
                        preview_ctx_new(session.session_id, webrtc), preview_ctx_free,
                        static_cast<GConnectFlags>(0));
  g_signal_connect_data(webrtc, "on-ice-candidate", G_CALLBACK(preview_on_ice_candidate),
                        preview_ctx_new(session.session_id, webrtc), preview_ctx_free,
                        static_cast<GConnectFlags>(0));
  g_signal_connect_data(webrtc, "notify::ice-connection-state", G_CALLBACK(preview_on_ice_state),
                        preview_ctx_new(session.session_id, webrtc), preview_ctx_free,
                        static_cast<GConnectFlags>(0));

  // This bin is attached to an already-PLAYING pipeline. Bring the downstream
  // side up first so appsrc cannot push its first MVS frame while the encoder
  // or WebRTC sink is still transitioning from NULL, which otherwise ends the
  // appsrc task permanently with GST_FLOW_NOT_NEGOTIATED.
  GstElement* downstream_first[] = {webrtc, caps, pay, parse, enc, scaps,
                                    scale,  convert, queue, appsrc};
  for (GstElement* e : downstream_first) gst_element_sync_state_with_parent(e);

  session.is_mvs = true;
  session.appsrc = appsrc;
  session.queue = queue;
  session.convert = convert;
  session.scale = scale;
  session.scaps = scaps;
  session.enc = enc;
  session.parse = parse;
  session.pay = pay;
  session.caps = caps;
  session.webrtc = webrtc;
  session.started_us = g_get_monotonic_time();

  mvs::g_worker.start_preview_feed(appsrc, id, session.session_id);
  start_preview_stats(session);
  log_line(session.camera_key, "MVS preview session " + session.session_id + " attached");
  return true;
#endif
}

void handle_mvs(Manager& /*manager*/, const std::string& op, JsonObject* obj) {
  const std::string rid = json_string_member(obj, "request_id");
#ifndef HAVE_MVS
  (void)op;
  emit_mvs_error(rid, "MVS SDK not built in");
#else
  mvs::Request req;
  req.request_id = rid;
  req.op = op.substr(4);  // strip "mvs_"
  auto s = [&](const char* k) { return json_string_member(obj, k); };
  // Read numbers via the node so an integer-valued JSON member (e.g. exposure_us:4500)
  // coerces cleanly instead of tripping json-glib's type-check warning.
  auto d = [&](const char* k) -> double {
    if (!json_object_has_member(obj, k)) return 0.0;
    JsonNode* n = json_object_get_member(obj, k);
    return (n && JSON_NODE_HOLDS_VALUE(n)) ? json_node_get_double(n) : 0.0;
  };
  auto i = [&](const char* k) { return static_cast<int>(std::lround(d(k))); };
  auto boolean = [&](const char* k) {
    return json_object_has_member(obj, k) && json_object_get_boolean_member(obj, k);
  };
  req.serial_number = s("serial_number");
  req.device_ip = s("device_ip");
  req.pixel_format = s("pixel_format");
  req.exposure_us = d("exposure_us");
  req.gain_db = d("gain_db");
  req.frame_rate = d("frame_rate");
  req.crop_x = d("crop_x");
  req.crop_y = d("crop_y");
  req.crop_w = d("crop_w");
  req.crop_h = d("crop_h");
  req.width = i("width");
  req.height = i("height");
  req.offset_x = i("offset_x");
  req.offset_y = i("offset_y");
  req.reverse_x = boolean("reverse_x");
  req.reverse_y = boolean("reverse_y");
  req.reset = boolean("reset");
  req.full_frame = boolean("full_frame");
  req.auto_config = boolean("auto_config");
  if ((req.op == "read" || req.op == "apply" || req.op == "live_apply" || req.op == "live_read") &&
      (req.serial_number.empty() || req.device_ip.empty())) {
    emit_mvs_error(rid, "GigE camera serial number and IP are required");
    return;
  }
  if ((req.op == "read" || req.op == "apply") && mvs::g_worker.preview_active()) {
    // The shared MVS ingest feed owns the exclusive camera handle for the
    // lifetime of a Workflow. Route config through that owner instead of
    // asking the operator to stop inference just to change exposure/gain.
    req.op = req.op == "read" ? "live_read" : "live_apply";
  }
  mvs::g_worker.submit(std::move(req));
#endif
}

