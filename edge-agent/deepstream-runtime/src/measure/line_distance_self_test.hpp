// Self-test for measure::line_distance on synthetic frames with a known line.
// Run by `ai-edge-ingest-manager --self-test-measure` on the Edge and by the
// portable `ai-measure-self-test` target anywhere a C++17 compiler exists.
//
// Each case is one invariant of ADR 009: the line is located within 0.5 px at
// 0/1/3 degrees, a saturated (orange) line and a glare streak do not move it,
// and a missing line, a colour cast, excess tilt, missing reference objects and
// an exhausted budget all yield found=false instead of a number.
#pragma once

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

#include "line_distance.hpp"

namespace measure {

struct SyntheticLine {
  double angle_deg{0};
  double centre_y{560};  // line position at x = width / 2 (u = length / 2 when vertical)
  bool present{true};
  double visible_until{1e9};  // the line is painted only for u below this (rest hidden)
  bool vertical{false};
  bool orange_below{false};
  bool glare_above{false};
  bool blue_cast{false};
};

struct SyntheticFrame {
  int width{1600}, height{1120};
  std::vector<std::uint8_t> pixels;  // BGR
  double k{0}, b{0};                 // true line, v = k*u + b
  FrameView view() const { return FrameView{pixels.data(), width, height, width * 3, 3}; }
};

inline SyntheticFrame render_line(const SyntheticLine& spec) {
  SyntheticFrame f;
  f.pixels.assign(static_cast<size_t>(f.width) * f.height * 3, 0);
  const double along_mid = (spec.vertical ? f.height : f.width) / 2.0;
  f.k = std::tan(spec.angle_deg * detail::kPi / 180.0);
  f.b = spec.centre_y - f.k * along_mid;
  std::uint32_t seed = 12345;
  auto noise = [&seed]() {
    seed = seed * 1664525u + 1013904223u;
    return static_cast<int>((seed >> 24) % 21) - 10;  // -10..10
  };
  auto bump = [](double d, double sigma) { return std::exp(-(d * d) / (2 * sigma * sigma)); };
  for (int y = 0; y < f.height; ++y) {
    for (int x = 0; x < f.width; ++x) {
      const double u = spec.vertical ? y : x;
      const double v = spec.vertical ? x : y;
      const double line_v = f.k * u + f.b;
      // Grey rubber with texture.
      double grey = 70 + noise();
      double white = spec.present && u < spec.visible_until ? 150 * bump(v - line_v, 1.2) : 0;
      double glare = 0;
      if (spec.glare_above && u >= 200 && u < 500) glare = 185 * bump(v - (line_v - 60), 1.0);
      double orange = spec.orange_below ? 170 * bump(v - (line_v + 40), 1.4) : 0;
      const double neutral = std::min(255.0, grey + white + glare);
      double bch = neutral, gch = neutral, rch = neutral;
      // Orange: strong red, some green, no blue -> high saturation.
      rch = std::min(255.0, rch + orange);
      gch = std::min(255.0, gch + orange * 0.55);
      if (spec.blue_cast) {
        bch = std::min(255.0, neutral * 1.0 + 40);
        gch = gch * 0.75;
        rch = rch * 0.45;
      }
      std::uint8_t* px = &f.pixels[(static_cast<size_t>(y) * f.width + x) * 3];
      px[0] = static_cast<std::uint8_t>(std::clamp(bch, 0.0, 255.0));
      px[1] = static_cast<std::uint8_t>(std::clamp(gch, 0.0, 255.0));
      px[2] = static_cast<std::uint8_t>(std::clamp(rch, 0.0, 255.0));
    }
  }
  return f;
}

// sizemark_boxes places "5D1 Q7 2702" (3 + 2 + 4 characters, 30 px tall)
// with their centres 46 px above a horizontal line.
inline std::vector<Box> sizemark_boxes(const SyntheticFrame& f, double above_px) {
  std::vector<Box> boxes;
  const double starts[] = {520, 560, 600, 720, 760, 880, 920, 960, 1000};
  for (double x : starts) {
    const double cx = x + 12;
    const double cy = f.k * cx + f.b - above_px;
    boxes.push_back(Box{x, cy - 15, 24, 30, "char"});
  }
  return boxes;
}

inline double true_distance(const SyntheticFrame& f, double cu, double cv) {
  return (f.k * cu - cv + f.b) / std::sqrt(f.k * f.k + 1);
}

inline bool line_distance_self_test(std::FILE* out) {
  bool ok = true;
  auto check = [&](const char* name, bool passed, const std::string& detail) {
    std::fprintf(out, "%s %-28s %s\n", passed ? "PASS" : "FAIL", name, detail.c_str());
    ok = ok && passed;
  };
  auto fmt = [](const char* format, double a, double b = 0, double c = 0) {
    char buffer[160];
    std::snprintf(buffer, sizeof(buffer), format, a, b, c);
    return std::string(buffer);
  };
  const Rect roi{0, 400, 1600, 700};
  LineDistanceParams base;
  base.scale = ScaleMethod::ReferenceHeight;
  base.reference_height_mm = 5.0;

  // Position accuracy at 0, 1 and 3 degrees, plus the distance to the boxes.
  for (double angle : {0.0, 1.0, 3.0}) {
    SyntheticLine spec;
    spec.angle_deg = angle;
    const SyntheticFrame f = render_line(spec);
    const auto boxes = sizemark_boxes(f, 46);
    const LineDistanceResult r = line_distance(f.view(), roi, boxes, base);
    // Reference centre is the median box centre; compare with the true line.
    std::vector<double> cx, cy;
    for (const auto& box : boxes) {
      cx.push_back(box.x + box.w / 2);
      cy.push_back(box.y + box.h / 2);
    }
    const double ref_u = detail::median(cx), ref_v = detail::median(cy);
    const double want = true_distance(f, ref_u, ref_v);
    const LineFit fit = find_line(f.view(), roi, base, detail::Clock::now() + std::chrono::seconds(1));
    double worst = 0;
    for (double x = 0; x <= 1600; x += 100) worst = std::max(worst, std::abs((fit.k * x + fit.b) - (f.k * x + f.b)));
    const bool passed = r.found && fit.found && worst < 0.5 && std::abs(r.distance_px - want) < 0.5 &&
                        std::abs(r.angle_deg - angle) < 0.05 && r.distance_mm &&
                        std::abs(*r.distance_mm - r.distance_px * 5.0 / 30.0) < 1e-9 && r.object_count == 9;
    char name[32];
    std::snprintf(name, sizeof(name), "position tilt %.0f deg", angle);
    check(name, passed,
          fmt("max line error %.3f px, distance %.3f px (true %.3f)", worst, r.distance_px, want) +
              fmt(", angle %.3f deg, %.0f strips", r.angle_deg, fit.strips_used));
  }

  {
    SyntheticLine spec;
    spec.angle_deg = 1.0;
    spec.orange_below = true;
    const SyntheticFrame f = render_line(spec);
    const LineDistanceResult r = line_distance(f.view(), roi, sizemark_boxes(f, 46), base);
    const double line_at_ref = f.k * r.line_x + f.b;
    check("orange line ignored", r.found && std::abs(r.line_y - line_at_ref) < 0.5,
          r.found ? fmt("line_y %.3f vs true %.3f", r.line_y, line_at_ref) : "found=false " + r.reason);
  }
  {
    SyntheticLine spec;
    spec.angle_deg = 1.0;
    spec.glare_above = true;
    const SyntheticFrame f = render_line(spec);
    const LineDistanceResult r = line_distance(f.view(), roi, sizemark_boxes(f, 46), base);
    const double line_at_ref = f.k * r.line_x + f.b;
    check("glare streak ignored", r.found && std::abs(r.line_y - line_at_ref) < 0.5 && r.confidence < 1.0,
          r.found ? fmt("line_y %.3f vs true %.3f, confidence %.3f", r.line_y, line_at_ref, r.confidence)
                  : "found=false " + r.reason);
  }
  {
    SyntheticLine spec;
    spec.present = false;
    const SyntheticFrame f = render_line(spec);
    const LineDistanceResult r = line_distance(f.view(), roi, sizemark_boxes(f, 46), base);
    check("no line -> found=false", !r.found && !r.distance_mm, "reason " + r.reason);
  }
  {
    SyntheticLine spec;
    spec.angle_deg = 1.0;
    spec.visible_until = 450;  // about 4 of 16 strips
    const SyntheticFrame f = render_line(spec);
    const LineDistanceResult r = line_distance(f.view(), roi, sizemark_boxes(f, 46), base);
    check("line in <half strips -> false", !r.found && r.reason == "too_few_strips", "reason " + r.reason);
  }
  {
    SyntheticLine spec;
    spec.angle_deg = 1.0;
    spec.blue_cast = true;
    const SyntheticFrame f = render_line(spec);
    const LineDistanceResult r = line_distance(f.view(), roi, sizemark_boxes(f, 46), base);
    check("blue cast -> found=false", !r.found, r.found ? fmt("unexpected distance %.3f", r.distance_px) : "reason " + r.reason);
  }
  {
    SyntheticLine spec;
    spec.angle_deg = 3.0;
    const SyntheticFrame f = render_line(spec);
    LineDistanceParams strict = base;
    strict.max_tilt_deg = 2.0;
    const LineDistanceResult r = line_distance(f.view(), roi, sizemark_boxes(f, 46), strict);
    check("tilt over max -> found=false", !r.found && r.reason == "tilt", "reason " + r.reason);
  }
  {
    SyntheticLine spec;
    const SyntheticFrame f = render_line(spec);
    LineDistanceParams filtered = base;
    filtered.classes = {"logo"};
    const LineDistanceResult none = line_distance(f.view(), roi, {}, base);
    const LineDistanceResult other = line_distance(f.view(), roi, sizemark_boxes(f, 46), filtered);
    check("no reference -> found=false", !none.found && none.reason == "no_reference" &&
                                             !other.found && other.reason == "no_reference",
          "reasons " + none.reason + ", " + other.reason);
  }
  {
    SyntheticLine spec;
    spec.angle_deg = 1.0;
    const SyntheticFrame f = render_line(spec);
    LineDistanceParams unscaled = base;
    unscaled.reference_height_mm = 0;
    const LineDistanceResult r = line_distance(f.view(), roi, sizemark_boxes(f, 46), unscaled);
    check("empty scale -> px only", r.found && !r.distance_mm && std::abs(r.distance_px - 46) < 0.6,
          fmt("distance_px %.3f", r.distance_px));
  }
  {
    SyntheticLine spec;
    spec.angle_deg = 1.0;
    const SyntheticFrame f = render_line(spec);
    LineDistanceParams grouped = base;
    grouped.center_mode = CenterMode::Groups;
    grouped.group_count = 3;
    const LineDistanceResult r = line_distance(f.view(), roi, sizemark_boxes(f, 46), grouped);
    bool passed = r.found && r.groups.size() == 3 && r.groups[0].object_count == 3 &&
                  r.groups[1].object_count == 2 && r.groups[2].object_count == 4;
    for (const auto& group : r.groups) passed = passed && std::abs(group.distance_px - 46) < 0.6;
    LineDistanceParams too_many = grouped;
    too_many.group_count = 12;
    const LineDistanceResult short_row = line_distance(f.view(), roi, sizemark_boxes(f, 46), too_many);
    passed = passed && !short_row.found && short_row.reason == "too_few_objects";
    check("groups split 3/2/4", passed,
          r.groups.size() == 3 ? fmt("counts %.0f/%.0f/", r.groups[0].object_count, r.groups[1].object_count) +
                                     fmt("%.0f, distances within 0.6 px of 46", r.groups[2].object_count)
                               : "found=" + std::string(r.found ? "true" : "false") + " " + r.reason);
  }
  {
    SyntheticLine spec;
    spec.vertical = true;
    spec.angle_deg = 2.0;
    spec.centre_y = 800;  // x of the line at the vertical midpoint
    const SyntheticFrame f = render_line(spec);
    LineDistanceParams vertical = base;
    vertical.orientation = Orientation::Vertical;
    vertical.scale = ScaleMethod::MmPerPx;
    vertical.mm_per_px = 0.1;
    // Boxes 40 px left of the line (positive distance).
    std::vector<Box> boxes;
    for (double y : {400.0, 440.0, 480.0}) {
      const double line_x = f.k * (y + 15) + f.b;
      boxes.push_back(Box{line_x - 40 - 12, y, 24, 30, "char"});
    }
    const LineDistanceResult r = line_distance(f.view(), Rect{650, 0, 950, 1120}, boxes, vertical);
    const double want = 40 / std::sqrt(f.k * f.k + 1);
    check("vertical line, mm_per_px", r.found && std::abs(r.distance_px - want) < 0.5 && r.distance_mm &&
                                          std::abs(*r.distance_mm - r.distance_px * 0.1) < 1e-9,
          r.found ? fmt("distance %.3f px (true %.3f)", r.distance_px, want) : "found=false " + r.reason);
  }
  {
    SyntheticLine spec;
    const SyntheticFrame f = render_line(spec);
    LineDistanceParams tight = base;
    tight.budget_ms = 0.001;
    const LineDistanceResult r = line_distance(f.view(), roi, sizemark_boxes(f, 46), tight);
    check("budget exceeded -> found=false", !r.found && r.reason == "budget", "reason " + r.reason);
  }
  {
    SyntheticLine spec;
    spec.angle_deg = 1.0;
    const SyntheticFrame f = render_line(spec);
    const auto boxes = sizemark_boxes(f, 46);
    constexpr int runs = 20;
    double total = 0, worst = 0;
    for (int i = 0; i < runs; ++i) {
      const LineDistanceResult r = line_distance(f.view(), roi, boxes, base);
      total += r.elapsed_ms;
      worst = std::max(worst, r.elapsed_ms);
    }
    check("time per call", total / runs < base.budget_ms,
          fmt("mean %.2f ms, max %.2f ms over 1600x300 ROI (budget %.0f ms)", total / runs, worst, base.budget_ms));
  }
  return ok;
}

}  // namespace measure
