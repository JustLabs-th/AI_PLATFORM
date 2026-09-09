#include <gst/gst.h>
#include <json-glib/json-glib.h>
#include <gstnvdsmeta.h>
#include <nvdsmeta.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <tuple>
#include <vector>

namespace {

// gst_element_get_request_pad was renamed in 1.20 (JetPack 6.2 target); the
// old name is still needed for 1.16 (JetPack 5 fleet) and warns there.
GstPad* request_pad(GstElement* element, const char* name) {
#if GST_CHECK_VERSION(1, 20, 0)
  return gst_element_request_pad_simple(element, name);
#else
  return gst_element_get_request_pad(element, name);
#endif
}

struct Point { double x{}; double y{}; };
struct Zone { std::string id; std::string name; std::vector<Point> polygon; };
struct Source { guint id{}; std::string camera_key; std::vector<Zone> zones; };
struct Manifest {
  std::string engine_path;
  double confidence{0.5};
  double iou{0.45};
  int max_objects{300};
  int stale_track_frames{90};
  // Consecutive tracked frames an object must hold a zone state before that
  // state is trusted — without this, ordinary per-frame bbox/tracker jitter
  // at a zone boundary flips point_in_polygon()'s result back and forth
  // every frame (~30fps, i.e. every ~33ms), and each false->true flip fired
  // its own one-shot "entered" event even though the object never actually
  // left. Symmetric on both entry and exit (see TrackState below) so a
  // single outside-jitter frame can't prematurely reset a confirmed "inside"
  // track either, which would otherwise let the very next frame re-fire.
  int min_track_frames{1};
  std::vector<Source> sources;
};

struct TrackState {
  bool inside{false};           // debounced/confirmed state
  bool armed{false};            // confirmed outside before an entry is legal
  int consecutive_inside{0};
  int consecutive_outside{0};
  guint64 last_frame{};
};

// Leaving a zone needs a longer confirmation than entering it. A detector's
// bottom-center anchor commonly oscillates across the polygon edge for a few
// frames while the vehicle itself has not left. Re-arming after one outside
// frame turns that jitter into an event storm.
constexpr int kMinimumExitFrames = 15;
using TrackKey = std::tuple<guint, guint64, std::string>;

struct App {
  Manifest manifest;
  GstElement* pipeline{};
  GstElement* streammux{};
  GMainLoop* loop{};
  std::map<TrackKey, TrackState> tracks;
  int exit_code{0};
};

std::string required_string(JsonObject* object, const char* key) {
  if (!json_object_has_member(object, key)) throw std::runtime_error(std::string("missing ") + key);
  const char* value = json_object_get_string_member(object, key);
  if (!value || !*value) throw std::runtime_error(std::string("empty ") + key);
  return value;
}

Manifest load_manifest(const std::string& path) {
  GError* error = nullptr;
  JsonParser* parser = json_parser_new();
  if (!json_parser_load_from_file(parser, path.c_str(), &error)) {
    std::string message = error ? error->message : "unknown JSON error";
    if (error) g_error_free(error);
    g_object_unref(parser);
    throw std::runtime_error("manifest parse failed: " + message);
  }
  JsonObject* root = json_node_get_object(json_parser_get_root(parser));
  JsonObject* inference = json_object_get_object_member(root, "inference");
  JsonObject* tracker = json_object_get_object_member(root, "tracker");
  Manifest result;
  result.engine_path = required_string(inference, "engine_path");
  result.confidence = json_object_get_double_member(inference, "confidence");
  result.iou = json_object_get_double_member(inference, "iou");
  result.max_objects = static_cast<int>(json_object_get_int_member(inference, "max_objects"));
  result.stale_track_frames = static_cast<int>(json_object_get_int_member(tracker, "stale_track_frames"));
  if (json_object_has_member(tracker, "min_track_frames")) {
    result.min_track_frames = std::max(1, static_cast<int>(json_object_get_int_member(tracker, "min_track_frames")));
  }
  JsonArray* sources = json_object_get_array_member(root, "sources");
  for (guint i = 0; i < json_array_get_length(sources); ++i) {
    JsonObject* source_json = json_array_get_object_element(sources, i);
    Source source;
    source.id = static_cast<guint>(json_object_get_int_member(source_json, "source_id"));
    source.camera_key = required_string(source_json, "camera_key");
    JsonArray* zones = json_object_get_array_member(source_json, "zones");
    for (guint z = 0; z < json_array_get_length(zones); ++z) {
      JsonObject* zone_json = json_array_get_object_element(zones, z);
      Zone zone{required_string(zone_json, "id"), required_string(zone_json, "name"), {}};
      JsonArray* polygon = json_object_get_array_member(zone_json, "polygon");
      for (guint p = 0; p < json_array_get_length(polygon); ++p) {
        JsonArray* point = json_array_get_array_element(polygon, p);
        zone.polygon.push_back({json_array_get_double_element(point, 0), json_array_get_double_element(point, 1)});
      }
      if (zone.polygon.size() < 3) throw std::runtime_error("zone polygon requires at least three points");
      source.zones.push_back(std::move(zone));
    }
    result.sources.push_back(std::move(source));
  }
  g_object_unref(parser);
  if (result.sources.empty()) throw std::runtime_error("manifest has no sources");
  return result;
}

bool point_in_polygon(const Point& point, const std::vector<Point>& polygon) {
  bool inside = false;
  for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++) {
    const Point& a = polygon[i];
    const Point& b = polygon[j];
    const bool crosses = ((a.y > point.y) != (b.y > point.y)) &&
      (point.x < (b.x - a.x) * (point.y - a.y) / ((b.y - a.y) + 1e-12) + a.x);
    if (crosses) inside = !inside;
  }
  return inside;
}

double distance_to_segment(const Point& p, const Point& a, const Point& b) {
  const double dx = b.x - a.x, dy = b.y - a.y;
  const double length2 = dx * dx + dy * dy;
  if (length2 <= 1e-12) return std::hypot(p.x - a.x, p.y - a.y);
  const double t = std::max(0.0, std::min(1.0, ((p.x-a.x)*dx + (p.y-a.y)*dy) / length2));
  return std::hypot(p.x - (a.x + t*dx), p.y - (a.y + t*dy));
}

double distance_to_polygon(const Point& point, const std::vector<Point>& polygon) {
  double distance = 1e9;
  for (size_t i = 0, j = polygon.size()-1; i < polygon.size(); j = i++)
    distance = std::min(distance, distance_to_segment(point, polygon[j], polygon[i]));
  return distance;
}

constexpr double kZoneHysteresis = 0.01; // normalized: ~13 px at 1280 wide

void emit_entry(const Source& source, const Zone& zone, const NvDsObjectMeta* object,
                guint frame_width, guint frame_height) {
  JsonBuilder* builder = json_builder_new();
  json_builder_begin_object(builder);
  json_builder_set_member_name(builder, "source_id");
  json_builder_add_int_value(builder, source.id);
  json_builder_set_member_name(builder, "payload");
  json_builder_begin_object(builder);
  json_builder_set_member_name(builder, "camera_key");
  json_builder_add_string_value(builder, source.camera_key.c_str());
  json_builder_set_member_name(builder, "track_id");
  json_builder_add_int_value(builder, static_cast<gint64>(object->object_id));
  json_builder_set_member_name(builder, "class_id");
  json_builder_add_int_value(builder, object->class_id);
  json_builder_set_member_name(builder, "class_name");
  json_builder_add_string_value(builder, "motortruck");
  json_builder_set_member_name(builder, "confidence");
  json_builder_add_double_value(builder, object->confidence);
  json_builder_set_member_name(builder, "zone_id");
  json_builder_add_string_value(builder, zone.id.c_str());
  json_builder_set_member_name(builder, "zone_name");
  json_builder_add_string_value(builder, zone.name.c_str());
  json_builder_set_member_name(builder, "inside");
  json_builder_add_boolean_value(builder, TRUE);
  json_builder_set_member_name(builder, "transition");
  json_builder_add_string_value(builder, "entered");
  json_builder_set_member_name(builder, "bbox");
  json_builder_begin_array(builder);
  json_builder_add_double_value(builder, object->rect_params.left / frame_width);
  json_builder_add_double_value(builder, object->rect_params.top / frame_height);
  json_builder_add_double_value(builder, object->rect_params.width / frame_width);
  json_builder_add_double_value(builder, object->rect_params.height / frame_height);
  json_builder_end_array(builder);
  json_builder_end_object(builder);
  json_builder_end_object(builder);
  JsonGenerator* generator = json_generator_new();
  JsonNode* root = json_builder_get_root(builder);
  json_generator_set_root(generator, root);
  gchar* encoded = json_generator_to_data(generator, nullptr);
  std::fputs(encoded, stdout);
  std::fputc('\n', stdout);
  std::fflush(stdout);
  g_free(encoded);
  json_node_free(root);
  g_object_unref(generator);
  g_object_unref(builder);
}

GstPadProbeReturn inference_probe(GstPad*, GstPadProbeInfo* info, gpointer user_data) {
  auto* app = static_cast<App*>(user_data);
  GstBuffer* buffer = GST_PAD_PROBE_INFO_BUFFER(info);
  NvDsBatchMeta* batch = gst_buffer_get_nvds_batch_meta(buffer);
  if (!batch) return GST_PAD_PROBE_OK;
  for (NvDsMetaList* frames = batch->frame_meta_list; frames; frames = frames->next) {
    auto* frame = static_cast<NvDsFrameMeta*>(frames->data);
    auto source_it = std::find_if(app->manifest.sources.begin(), app->manifest.sources.end(),
      [frame](const Source& source) { return source.id == frame->source_id; });
    if (source_it == app->manifest.sources.end() || frame->source_frame_width == 0 || frame->source_frame_height == 0) continue;
    for (NvDsMetaList* objects = frame->obj_meta_list; objects; objects = objects->next) {
      auto* object = static_cast<NvDsObjectMeta*>(objects->data);
      if (object->class_id != 0 || object->object_id == UNTRACKED_OBJECT_ID) continue;
      const Point anchor{
        (object->rect_params.left + object->rect_params.width * 0.5) / frame->source_frame_width,
        (object->rect_params.top + object->rect_params.height) / frame->source_frame_height
      };
      for (const Zone& zone : source_it->zones) {
        TrackKey key{frame->source_id, object->object_id, zone.id};
        TrackState& state = app->tracks[key];
        const bool geometrically_inside = point_in_polygon(anchor, zone.polygon);
        const double boundary_distance = distance_to_polygon(anchor, zone.polygon);
        const bool now_inside = geometrically_inside && boundary_distance >= kZoneHysteresis;
        const bool now_outside = !geometrically_inside && boundary_distance >= kZoneHysteresis;
        const int min_frames = app->manifest.min_track_frames;
        if (now_inside) {
          state.consecutive_inside++;
          state.consecutive_outside = 0;
          if (state.armed && !state.inside && state.consecutive_inside >= min_frames) {
            state.inside = true;
            state.armed = false;
            emit_entry(*source_it, zone, object, frame->source_frame_width, frame->source_frame_height);
          }
        } else if (now_outside) {
          state.consecutive_outside++;
          state.consecutive_inside = 0;
          if (state.inside) {
            const int exit_frames = std::max(min_frames, kMinimumExitFrames);
            if (state.consecutive_outside >= exit_frames) {
              state.inside = false;
              state.armed = true;
            }
          } else if (state.consecutive_outside >= min_frames) {
            // A newly observed track must first be confirmed outside. Merely
            // appearing inside a polygon is occupancy, not an entry.
            state.armed = true;
          }
        } else {
          // Neutral hysteresis band: bbox jitter around the boundary must not
          // arm, enter, or exit the track.
          state.consecutive_inside = 0;
          state.consecutive_outside = 0;
        }
        state.last_frame = frame->frame_num;
      }
    }
    for (auto it = app->tracks.begin(); it != app->tracks.end();) {
      const bool same_source = std::get<0>(it->first) == frame->source_id;
	  const guint64 current_frame = static_cast<guint64>(std::max(frame->frame_num, 0));
      const bool stale = current_frame > it->second.last_frame + static_cast<guint64>(app->manifest.stale_track_frames);
      if (same_source && stale) it = app->tracks.erase(it); else ++it;
    }
  }
  return GST_PAD_PROBE_OK;
}

void decode_pad_added(GstElement*, GstPad* pad, gpointer user_data) {
  GstElement* bin = static_cast<GstElement*>(user_data);
  GstCaps* caps = gst_pad_get_current_caps(pad);
  if (!caps) caps = gst_pad_query_caps(pad, nullptr);
  const GstStructure* structure = caps ? gst_caps_get_structure(caps, 0) : nullptr;
  const gchar* name = structure ? gst_structure_get_name(structure) : "";
  if (g_str_has_prefix(name, "video/")) {
    GstCapsFeatures* features = gst_caps_get_features(caps, 0);
    if (!gst_caps_features_contains(features, "memory:NVMM")) {
      g_printerr("decoder did not negotiate NVMM memory\n");
    } else {
      GstPad* ghost = gst_element_get_static_pad(bin, "src");
      if (!gst_ghost_pad_set_target(GST_GHOST_PAD(ghost), pad)) g_printerr("failed to link decoder source\n");
      gst_object_unref(ghost);
    }
  }
  if (caps) gst_caps_unref(caps);
}

GstElement* create_source_bin(guint source_id, const std::string& uri) {
  std::string name = "source-bin-" + std::to_string(source_id);
  GstElement* bin = gst_bin_new(name.c_str());
  GstElement* decode = gst_element_factory_make("uridecodebin", (name + "-decode").c_str());
  if (!bin || !decode) throw std::runtime_error("could not create source decoder");
  g_object_set(decode, "uri", uri.c_str(), nullptr);
  g_signal_connect(decode, "pad-added", G_CALLBACK(decode_pad_added), bin);
  gst_bin_add(GST_BIN(bin), decode);
  GstPad* ghost = gst_ghost_pad_new_no_target("src", GST_PAD_SRC);
  gst_element_add_pad(bin, ghost);
  return bin;
}

std::string write_infer_config(const Manifest& manifest, const std::string& manifest_path) {
  const char* parser = std::getenv("DEEPSTREAM_YOLO_PARSER_LIBRARY");
  if (!parser || !*parser) parser = "/usr/local/lib/libai_yolo_parser.so";
  std::string path = manifest_path + ".nvinfer.ini";
  std::ofstream out(path, std::ios::trunc);
  if (!out) throw std::runtime_error("cannot write nvinfer config");
  out << "[property]\n"
      << "gpu-id=0\nmodel-engine-file=" << manifest.engine_path << "\n"
      << "batch-size=" << manifest.sources.size() << "\nnetwork-mode=2\n"
      << "net-scale-factor=0.00392156862745098\n"
      << "num-detected-classes=1\nnetwork-type=0\ncluster-mode=2\n"
      << "gie-unique-id=1\nmaintain-aspect-ratio=1\nsymmetric-padding=1\n"
      << "custom-lib-path=" << parser << "\nparse-bbox-func-name=NvDsInferParseYolo\n"
      << "[class-attrs-all]\npre-cluster-threshold=" << manifest.confidence << "\n"
      << "nms-iou-threshold=" << manifest.iou << "\ntopk=" << manifest.max_objects << "\n";
  return path;
}

gboolean bus_message(GstBus*, GstMessage* message, gpointer user_data) {
  auto* app = static_cast<App*>(user_data);
  if (GST_MESSAGE_TYPE(message) == GST_MESSAGE_EOS) {
    g_main_loop_quit(app->loop);
  } else if (GST_MESSAGE_TYPE(message) == GST_MESSAGE_ERROR) {
    GError* error = nullptr;
    gchar* debug = nullptr;
    gst_message_parse_error(message, &error, &debug);
    g_printerr("pipeline error: %s\n", error ? error->message : "unknown");
	app->exit_code = 1;
    if (error) g_error_free(error);
    g_free(debug);
    g_main_loop_quit(app->loop);
  }
  return TRUE;
}

GstElement* require_element(const char* factory, const char* name) {
  GstElement* element = gst_element_factory_make(factory, name);
  if (!element) throw std::runtime_error(std::string("missing GStreamer element: ") + factory);
  return element;
}

int run(const std::string& manifest_path) {
  App app;
  app.manifest = load_manifest(manifest_path);
  app.pipeline = gst_pipeline_new("ai-deepstream-runtime");
  app.streammux = require_element("nvstreammux", "streammux");
  GstElement* infer = require_element("nvinfer", "primary-inference");
  GstElement* tracker = require_element("nvtracker", "tracker");
  GstElement* sink = require_element("fakesink", "event-sink");
  if (!app.pipeline) throw std::runtime_error("could not create pipeline");
  g_object_set(app.streammux, "batch-size", static_cast<guint>(app.manifest.sources.size()),
               "width", 1280, "height", 720, "live-source", TRUE,
               "batched-push-timeout", 66000, nullptr);
  const std::string infer_config = write_infer_config(app.manifest, manifest_path);
  g_object_set(infer, "config-file-path", infer_config.c_str(), nullptr);
  const char* tracker_lib = std::getenv("DEEPSTREAM_TRACKER_LIBRARY");
  const char* tracker_cfg = std::getenv("DEEPSTREAM_TRACKER_CONFIG");
  if (!tracker_lib) tracker_lib = "/opt/nvidia/deepstream/deepstream/lib/libnvds_nvmultiobjecttracker.so";
  if (!tracker_cfg) tracker_cfg = "/opt/nvidia/deepstream/deepstream/samples/configs/deepstream-app/config_tracker_NvDCF_perf.yml";
  g_object_set(tracker, "ll-lib-file", tracker_lib, "ll-config-file", tracker_cfg,
               "tracker-width", 640, "tracker-height", 384, nullptr);
  g_object_set(sink, "sync", FALSE, "async", FALSE, nullptr);
  gst_bin_add_many(GST_BIN(app.pipeline), app.streammux, infer, tracker, sink, nullptr);
  if (!gst_element_link_many(app.streammux, infer, tracker, sink, nullptr)) throw std::runtime_error("failed to link inference pipeline");

  for (const Source& source : app.manifest.sources) {
    const std::string env_name = "AI_CAMERA_RTSP_" + std::to_string(source.id);
    const char* uri = std::getenv(env_name.c_str());
    if (!uri || !*uri) throw std::runtime_error("missing camera binding for source " + std::to_string(source.id));
    GstElement* source_bin = create_source_bin(source.id, uri);
    gst_bin_add(GST_BIN(app.pipeline), source_bin);
    GstPad* src = gst_element_get_static_pad(source_bin, "src");
    const std::string sink_name = "sink_" + std::to_string(source.id);
    GstPad* mux_sink = request_pad(app.streammux, sink_name.c_str());
    if (!src || !mux_sink || gst_pad_link(src, mux_sink) != GST_PAD_LINK_OK) throw std::runtime_error("failed to connect camera source");
    gst_object_unref(src);
    gst_object_unref(mux_sink);
  }
  GstPad* tracker_src = gst_element_get_static_pad(tracker, "src");
  gst_pad_add_probe(tracker_src, GST_PAD_PROBE_TYPE_BUFFER, inference_probe, &app, nullptr);
  gst_object_unref(tracker_src);
  app.loop = g_main_loop_new(nullptr, FALSE);
  GstBus* bus = gst_pipeline_get_bus(GST_PIPELINE(app.pipeline));
  gst_bus_add_watch(bus, bus_message, &app);
  gst_object_unref(bus);
  if (gst_element_set_state(app.pipeline, GST_STATE_PLAYING) == GST_STATE_CHANGE_FAILURE) throw std::runtime_error("pipeline failed to start");
  g_main_loop_run(app.loop);
  gst_element_set_state(app.pipeline, GST_STATE_NULL);
  g_main_loop_unref(app.loop);
  gst_object_unref(app.pipeline);
  return app.exit_code;
}

}  // namespace

int main(int argc, char** argv) {
  gst_init(&argc, &argv);
  if (argc != 3 || std::string(argv[1]) != "--manifest") {
    std::cerr << "usage: ai-deepstream-runtime --manifest <path>\n";
    return 2;
  }
  try {
    return run(argv[2]);
  } catch (const std::exception& error) {
    std::cerr << "fatal: " << error.what() << '\n';
    return 1;
  }
}
