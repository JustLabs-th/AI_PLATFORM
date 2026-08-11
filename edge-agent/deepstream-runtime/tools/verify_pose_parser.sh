#!/usr/bin/env bash
set -euo pipefail

runtime="${1:-/usr/local/bin/ai-edge-ingest-manager}"
if [[ ! -x "$runtime" ]]; then
  echo "runtime not executable: $runtime" >&2
  exit 2
fi

"$runtime" --self-test-pose-parser
