struct Point {
  double x{};
  double y{};
};

struct Zone {
  std::string id;
  std::string name;
  std::vector<Point> polygon;
  std::string trigger_mode{"entry"};
};

struct TrackState {
  bool inside{false};        // debounced/confirmed state
  bool armed{false};         // confirmed outside before an entry is legal
  int consecutive_inside{0};
  int consecutive_outside{0};
  guint64 last_frame{};
};

// Leaving a zone needs a longer confirmation than entering it. A detector's
// bottom-center anchor commonly oscillates across the polygon edge for a few
// frames while the vehicle itself has not left. Re-arming after one outside
// frame turns that jitter into an event storm.
constexpr int kMinimumExitFrames = 15;
constexpr double kZoneHysteresis = 0.01;  // normalized: ~13 px at 1280 wide

// source_id, track_id, zone_id — scoped inside one branch, so two Workflows
// watching the same camera keep entirely separate zone state.
using TrackKey = std::tuple<int, guint64, std::string>;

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
  const double t = std::max(0.0, std::min(1.0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return std::hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

double distance_to_polygon(const Point& point, const std::vector<Point>& polygon) {
  double distance = 1e9;
  for (size_t i = 0, j = polygon.size() - 1; i < polygon.size(); j = i++)
    distance = std::min(distance, distance_to_segment(point, polygon[j], polygon[i]));
  return distance;
}

// WorkflowBranch owns one deployment's private inference chain:
//   NVMM tee -> queue -> nvstreammux -> primary nvinfer -> nvtracker
//            -> zero or more secondary nvinfer elements -> sink
// The mux is per branch, not shared, because batch size and push timeout are
// per-Workflow properties: sharing one mux would couple an idle Workflow's
// batching to a busy one's, which is exactly the cross-Workflow interference
// this migration exists to remove.
