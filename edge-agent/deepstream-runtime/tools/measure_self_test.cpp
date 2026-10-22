// Portable runner for the Image Measure self-test. Needs only a C++17
// compiler, so the operation can be verified off the Jetson:
//   g++ -std=c++17 -O2 -Wall -Wextra -Wpedantic -Isrc tools/measure_self_test.cpp
// The same test runs on the device as `ai-edge-ingest-manager --self-test-measure`.
#include <cstdio>

#include "measure/line_distance_self_test.hpp"

int main() {
  const bool ok = measure::line_distance_self_test(stdout);
  std::fprintf(ok ? stdout : stderr, "line_distance self-test %s\n", ok ? "passed" : "FAILED");
  return ok ? 0 : 1;
}
