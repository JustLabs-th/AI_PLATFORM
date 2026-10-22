#!/usr/bin/env bash
# Image Measure (ADR 009) checks on the Edge, before and after a live run.
#
#   tools/verify_measure.sh [runtime]          offline: features, self-test, payload shape
#   tools/verify_measure.sh [runtime] --live   also prints the measure log lines from the
#                                              running ingest manager (journal, last 10 min)
#
# The live accuracy check (ADR 009 phase 5) is manual: deploy the sizemark
# Workflow with a Measure node, measure 5-10 tyres with a ruler or vernier,
# compare with event.measurements[...].distance_mm, and adjust
# reference_height_mm until the error is within about +/-0.3 mm.
set -euo pipefail

runtime="${1:-/usr/local/bin/ai-edge-ingest-manager}"
if [[ ! -x "$runtime" ]]; then
  echo "runtime not executable: $runtime" >&2
  exit 2
fi

features="$("$runtime" --features)"
echo "features: $features"
grep -q '"image_measure_v1"' <<<"$features" || { echo "runtime does not report image_measure_v1" >&2; exit 1; }

# Synthetic frames with a known line: position within 0.5 px at 0/1/3 degrees,
# found=false for no line, colour cast, tilt, missing reference and budget,
# and the time per call on this CPU.
"$runtime" --self-test-measure

# The exact bytes the Agent parses (add_measurements_json).
"$runtime" --measure-payload-sample

if [[ "${2:-}" == "--live" ]]; then
  # First evaluations per node log found/reason and elapsed ms; budget
  # overruns are logged too. Compare elapsed ms with the 52 fps frame time.
  journalctl -u edge-agent --since "-10 min" --no-pager | grep -E "measure '" | tail -n 40 || true
fi
