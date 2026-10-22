// Image Measure node, operation `line_distance` (ADR 009).
//
// Finds a thin white line inside an ROI of a host BGR frame and measures the
// perpendicular distance from it to the median centre of a model's boxes.
// Pure C++ with no GStreamer, DeepStream or OpenCV dependency, so the same code
// runs in ai-edge-ingest-manager and in the portable self-test
// (tools/measure_self_test.cpp). The maths follows the prototype in
// docs/prototypes/center-line/line_distance_proto.py:
//
//   1. ridge R(v) = V(v) - (V(v-4) + V(v+4)) / 2 on HSV value, counted only where
//      HSV saturation is below the "white" limit;
//   2. 16 strips along the line; in each, the row with the highest mean R, kept
//      only as a clear peak, refined to sub-pixel with a parabola;
//   3. line v = k*u + b: robust start (median of pairwise slopes), drop strips
//      more than 6 px off, least-squares refit;
//   4. d = (k*cu - cv + b) / sqrt(k^2 + 1), positive when the reference centre
//      is above (horizontal line) or left of (vertical line) the line.
//
// (u, v) are the along-line and across-line axes: (x, y) for a horizontal
// line, (y, x) for a vertical one. Every failure returns found=false with a
// reason and no numbers; the node never reports a value it did not measure.
#pragma once

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace measure {

// A model box in source-frame pixels.
struct Box {
  double x{}, y{}, w{}, h{};
  std::string class_name;
};

// A packed 8-bit BGR (3 channels) or BGRx (4 channels) host frame.
struct FrameView {
  const std::uint8_t* data{};
  int width{};
  int height{};
  int stride{};
  int channels{3};
};

// Half-open pixel rectangle [x0, x1) x [y0, y1).
struct Rect {
  int x0{}, y0{}, x1{}, y1{};
};

enum class Orientation { Horizontal, Vertical };
enum class CenterMode { Row, Groups };
enum class ScaleMethod { None, ReferenceHeight, MmPerPx, Camera };

struct LineDistanceParams {
  Orientation orientation{Orientation::Horizontal};
  int saturation_max{60};  // "white" = HSV S below this (OpenCV 0-255 scale)
  double max_tilt_deg{5.0};
  int strips{16};
  int ridge_offset{4};
  double min_peak{25.0};    // minimum strip-mean ridge response, V units
  double peak_ratio{3.0};   // the peak must also stand this far above the strip's mean
  double outlier_px{6.0};
  std::vector<std::string> classes;  // empty = every class
  CenterMode center_mode{CenterMode::Row};
  int group_count{0};
  ScaleMethod scale{ScaleMethod::ReferenceHeight};
  // Scale inputs: 0 (or negative) means "not entered yet" -> distance_mm null.
  double reference_height_mm{0};
  double mm_per_px{0};
  double camera_distance_mm{0};
  double pixel_size_um{0};
  double focal_length_mm{0};
  double budget_ms{20.0};
};

struct LineFit {
  bool found{false};
  std::string reason;
  double k{0}, b{0};  // v = k*u + b, in frame pixels
  int strips_used{0};
  double residual_px{0};
};

struct GroupResult {
  int index{};
  double distance_px{};
  std::optional<double> distance_mm;
  double ref_x{}, ref_y{};
  int object_count{};
};

struct LineDistanceResult {
  bool found{false};
  std::string reason;  // set when !found
  double distance_px{0};
  std::optional<double> distance_mm;
  double line_x{0}, line_y{0};  // foot of the perpendicular from the reference, px
  double angle_deg{0};
  double ref_x{0}, ref_y{0};
  int object_count{0};
  double confidence{0};  // fraction of strips that agree with the fitted line
  std::vector<GroupResult> groups;
  double elapsed_ms{0};
};

namespace detail {

constexpr double kPi = 3.14159265358979323846;

using Clock = std::chrono::steady_clock;

inline double elapsed_ms(Clock::time_point start) {
  return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

inline double median(std::vector<double> values) {
  if (values.empty()) return 0.0;
  const size_t mid = values.size() / 2;
  std::nth_element(values.begin(), values.begin() + static_cast<long>(mid), values.end());
  const double upper = values[mid];
  if (values.size() % 2 == 1) return upper;
  const double lower = *std::max_element(values.begin(), values.begin() + static_cast<long>(mid));
  return 0.5 * (lower + upper);
}

inline bool least_squares(const std::vector<double>& u, const std::vector<double>& v,
                          const std::vector<bool>& keep, double& k, double& b) {
  double n = 0, su = 0, sv = 0, suu = 0, suv = 0;
  for (size_t i = 0; i < u.size(); ++i) {
    if (!keep[i]) continue;
    n += 1;
    su += u[i];
    sv += v[i];
    suu += u[i] * u[i];
    suv += u[i] * v[i];
  }
  const double den = n * suu - su * su;
  if (n < 2 || std::abs(den) < 1e-9) return false;
  k = (n * suv - su * sv) / den;
  b = (sv - k * su) / n;
  return true;
}

}  // namespace detail

// to_frame maps an (along, across) point back to frame (x, y).
inline std::pair<double, double> to_frame(Orientation orientation, double u, double v) {
  return orientation == Orientation::Horizontal ? std::make_pair(u, v) : std::make_pair(v, u);
}

// find_line locates the line inside roi. Bounded by deadline: a fit that runs
// past it is abandoned with reason "budget".
inline LineFit find_line(const FrameView& frame, Rect roi, const LineDistanceParams& p,
                         detail::Clock::time_point deadline) {
  LineFit fit;
  roi.x0 = std::clamp(roi.x0, 0, frame.width);
  roi.x1 = std::clamp(roi.x1, 0, frame.width);
  roi.y0 = std::clamp(roi.y0, 0, frame.height);
  roi.y1 = std::clamp(roi.y1, 0, frame.height);
  const bool horizontal = p.orientation == Orientation::Horizontal;
  const int u0 = horizontal ? roi.x0 : roi.y0;
  const int v0 = horizontal ? roi.y0 : roi.x0;
  const int along = horizontal ? roi.x1 - roi.x0 : roi.y1 - roi.y0;
  const int across = horizontal ? roi.y1 - roi.y0 : roi.x1 - roi.x0;
  const int off = std::max(1, p.ridge_offset);
  const int strips = std::max(2, p.strips);
  if (!frame.data || frame.channels < 3 || along < strips * 2 || across < 2 * off + 3) {
    fit.reason = "roi";
    return fit;
  }

  // HSV value and saturation of the ROI, stored [v * along + u]. OpenCV's 8-bit
  // HSV: V = max(B,G,R), S = round(255 * (V - min) / V).
  static thread_local std::vector<std::uint8_t> value, saturation;
  value.resize(static_cast<size_t>(along) * across);
  saturation.resize(value.size());
  for (int v = 0; v < across; ++v) {
    for (int u = 0; u < along; ++u) {
      const int x = horizontal ? u0 + u : v0 + v;
      const int y = horizontal ? v0 + v : u0 + u;
      const std::uint8_t* px = frame.data + static_cast<size_t>(y) * frame.stride +
                               static_cast<size_t>(x) * frame.channels;
      const int hi = std::max({px[0], px[1], px[2]});
      const int lo = std::min({px[0], px[1], px[2]});
      const size_t at = static_cast<size_t>(v) * along + u;
      value[at] = static_cast<std::uint8_t>(hi);
      saturation[at] = static_cast<std::uint8_t>(hi == 0 ? 0 : (255 * (hi - lo) + hi / 2) / hi);
    }
    if ((v & 63) == 0 && detail::Clock::now() > deadline) {
      fit.reason = "budget";
      return fit;
    }
  }

  std::vector<double> us, vs;
  std::vector<double> profile(static_cast<size_t>(across), 0.0);
  for (int s = 0; s < strips; ++s) {
    const int a = s * along / strips;
    const int z = (s + 1) * along / strips;
    double total = 0;
    int counted = 0;
    for (int v = off; v < across - off; ++v) {
      double sum = 0;
      const size_t row = static_cast<size_t>(v) * along;
      const size_t above = static_cast<size_t>(v - off) * along;
      const size_t below = static_cast<size_t>(v + off) * along;
      for (int u = a; u < z; ++u) {
        if (saturation[row + u] >= p.saturation_max) continue;
        const double ridge = value[row + u] - 0.5 * (value[above + u] + value[below + u]);
        if (ridge > 0) sum += ridge;
      }
      profile[v] = sum / (z - a);
      total += profile[v];
      ++counted;
    }
    int peak = off;
    for (int v = off + 1; v < across - off; ++v) {
      if (profile[v] > profile[peak]) peak = v;
    }
    const double mean = counted > 0 ? total / counted : 0.0;
    if (profile[peak] < p.min_peak || profile[peak] < p.peak_ratio * mean) continue;
    double delta = 0;
    if (peak > off && peak < across - off - 1) {
      const double l = profile[peak - 1], c = profile[peak], r = profile[peak + 1];
      const double den = l - 2 * c + r;
      if (den < 0) delta = std::clamp(0.5 * (l - r) / den, -0.5, 0.5);
    }
    us.push_back(u0 + 0.5 * (a + z - 1));
    vs.push_back(v0 + peak + delta);
    if (detail::Clock::now() > deadline) {
      fit.reason = "budget";
      return fit;
    }
  }

  const int needed = (strips + 1) / 2;  // at least half the strips must agree
  if (us.empty()) {
    fit.reason = "no_line";
    return fit;
  }
  if (static_cast<int>(us.size()) < needed) {
    fit.reason = "too_few_strips";
    return fit;
  }

  // Robust start: median of pairwise slopes, then the median intercept. A
  // plain least-squares start would be dragged by a glare strip far from the
  // line and could then reject the good strips along with it.
  std::vector<double> slopes;
  for (size_t i = 0; i < us.size(); ++i) {
    for (size_t j = i + 1; j < us.size(); ++j) {
      if (std::abs(us[j] - us[i]) > 1e-9) slopes.push_back((vs[j] - vs[i]) / (us[j] - us[i]));
    }
  }
  double k = detail::median(slopes);
  std::vector<double> intercepts(us.size());
  for (size_t i = 0; i < us.size(); ++i) intercepts[i] = vs[i] - k * us[i];
  double b = detail::median(intercepts);

  std::vector<bool> keep(us.size());
  int kept = 0;
  for (size_t i = 0; i < us.size(); ++i) {
    keep[i] = std::abs(vs[i] - (k * us[i] + b)) < p.outlier_px;
    kept += keep[i] ? 1 : 0;
  }
  if (kept < needed || !detail::least_squares(us, vs, keep, k, b)) {
    fit.reason = "too_few_strips";
    return fit;
  }
  // Re-select against the refined line and refit once more, so the reported
  // line and confidence describe the same set of strips.
  kept = 0;
  for (size_t i = 0; i < us.size(); ++i) {
    keep[i] = std::abs(vs[i] - (k * us[i] + b)) < p.outlier_px;
    kept += keep[i] ? 1 : 0;
  }
  if (kept < needed || !detail::least_squares(us, vs, keep, k, b)) {
    fit.reason = "too_few_strips";
    return fit;
  }
  const double angle = std::atan(k) * 180.0 / detail::kPi;
  if (std::abs(angle) > p.max_tilt_deg) {
    fit.reason = "tilt";
    return fit;
  }
  double residual = 0;
  for (size_t i = 0; i < us.size(); ++i) {
    if (keep[i]) residual += std::abs(vs[i] - (k * us[i] + b));
  }
  fit.found = true;
  fit.k = k;
  fit.b = b;
  fit.strips_used = kept;
  fit.residual_px = residual / kept;
  return fit;
}

// mm_per_px returns the scale for the selected method, or nullopt when its
// input has not been entered (the node then reports distance_px only).
inline std::optional<double> mm_per_px(const LineDistanceParams& p, const std::vector<Box>& boxes) {
  switch (p.scale) {
    case ScaleMethod::ReferenceHeight: {
      if (!(p.reference_height_mm > 0) || boxes.empty()) return std::nullopt;
      std::vector<double> heights;
      for (const auto& box : boxes) heights.push_back(box.h);
      const double h = detail::median(heights);
      if (!(h > 0)) return std::nullopt;
      return p.reference_height_mm / h;
    }
    case ScaleMethod::MmPerPx:
      if (!(p.mm_per_px > 0)) return std::nullopt;
      return p.mm_per_px;
    case ScaleMethod::Camera:
      if (!(p.camera_distance_mm > 0) || !(p.pixel_size_um > 0) || !(p.focal_length_mm > 0))
        return std::nullopt;
      return p.camera_distance_mm * (p.pixel_size_um / 1000.0) / p.focal_length_mm;
    case ScaleMethod::None:
      break;
  }
  return std::nullopt;
}

// line_distance runs the whole operation for one frame. boxes are the
// reference model's objects for this same frame, in frame pixels.
inline LineDistanceResult line_distance(const FrameView& frame, Rect roi, const std::vector<Box>& boxes,
                                        const LineDistanceParams& p) {
  const auto started = detail::Clock::now();
  const auto deadline = started + std::chrono::microseconds(
                                      static_cast<long long>(std::max(0.1, p.budget_ms) * 1000.0));
  LineDistanceResult result;
  auto fail = [&](const std::string& reason) {
    LineDistanceResult failed;
    failed.reason = reason;
    failed.object_count = result.object_count;
    failed.elapsed_ms = detail::elapsed_ms(started);
    return failed;
  };

  std::vector<Box> selected;
  for (const auto& box : boxes) {
    if (!(box.w > 0) || !(box.h > 0)) continue;
    if (p.classes.empty() ||
        std::find(p.classes.begin(), p.classes.end(), box.class_name) != p.classes.end()) {
      selected.push_back(box);
    }
  }
  result.object_count = static_cast<int>(selected.size());
  if (selected.empty()) return fail("no_reference");
  if (p.center_mode == CenterMode::Groups &&
      (p.group_count < 2 || static_cast<int>(selected.size()) < p.group_count)) {
    return fail("too_few_objects");
  }

  const LineFit fit = find_line(frame, roi, p, deadline);
  if (!fit.found) return fail(fit.reason);

  const bool horizontal = p.orientation == Orientation::Horizontal;
  const double norm = std::sqrt(fit.k * fit.k + 1.0);
  const std::optional<double> scale = mm_per_px(p, selected);
  // Centre of a set of boxes in (u, v): component-wise median of box centres.
  auto centre = [&](const std::vector<Box>& set) {
    std::vector<double> cu, cv;
    for (const auto& box : set) {
      const double cx = box.x + box.w * 0.5, cy = box.y + box.h * 0.5;
      cu.push_back(horizontal ? cx : cy);
      cv.push_back(horizontal ? cy : cx);
    }
    return std::make_pair(detail::median(cu), detail::median(cv));
  };
  auto distance = [&](double u, double v) { return (fit.k * u - v + fit.b) / norm; };

  const auto [ref_u, ref_v] = centre(selected);
  result.distance_px = distance(ref_u, ref_v);
  if (scale) result.distance_mm = result.distance_px * *scale;
  const double t = (ref_u + (ref_v - fit.b) * fit.k) / (norm * norm);
  std::tie(result.line_x, result.line_y) = to_frame(p.orientation, t, fit.k * t + fit.b);
  std::tie(result.ref_x, result.ref_y) = to_frame(p.orientation, ref_u, ref_v);
  result.angle_deg = std::atan(fit.k) * 180.0 / detail::kPi;
  result.confidence = static_cast<double>(fit.strips_used) / std::max(2, p.strips);

  if (p.center_mode == CenterMode::Groups) {
    // Order along the line, then split at the (group_count - 1) widest gaps
    // between one box's trailing edge and the next box's leading edge.
    std::vector<Box> ordered = selected;
    auto start = [&](const Box& box) { return horizontal ? box.x : box.y; };
    auto end = [&](const Box& box) { return horizontal ? box.x + box.w : box.y + box.h; };
    std::sort(ordered.begin(), ordered.end(), [&](const Box& a, const Box& b) {
      return start(a) + 0.5 * (end(a) - start(a)) < start(b) + 0.5 * (end(b) - start(b));
    });
    std::vector<std::pair<double, size_t>> gaps;  // (gap, index of the box before it)
    for (size_t i = 0; i + 1 < ordered.size(); ++i) gaps.emplace_back(start(ordered[i + 1]) - end(ordered[i]), i);
    std::stable_sort(gaps.begin(), gaps.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
    std::vector<size_t> cuts;
    for (int g = 0; g < p.group_count - 1; ++g) cuts.push_back(gaps[g].second);
    std::sort(cuts.begin(), cuts.end());
    size_t from = 0;
    for (size_t g = 0; g <= cuts.size(); ++g) {
      const size_t to = g < cuts.size() ? cuts[g] + 1 : ordered.size();
      const std::vector<Box> members(ordered.begin() + static_cast<long>(from), ordered.begin() + static_cast<long>(to));
      const auto [gu, gv] = centre(members);
      GroupResult group;
      group.index = static_cast<int>(g);
      group.distance_px = distance(gu, gv);
      if (scale) group.distance_mm = group.distance_px * *scale;
      std::tie(group.ref_x, group.ref_y) = to_frame(p.orientation, gu, gv);
      group.object_count = static_cast<int>(members.size());
      result.groups.push_back(group);
      from = to;
    }
  }

  result.elapsed_ms = detail::elapsed_ms(started);
  if (detail::Clock::now() > deadline) return fail("budget");
  result.found = true;
  return result;
}

}  // namespace measure
