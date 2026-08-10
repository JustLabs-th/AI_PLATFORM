#!/bin/sh
set -eu

DURATION_SEC="${DURATION_SEC:-86400}"
INTERVAL_SEC="${INTERVAL_SEC:-60}"
MAX_MEMORY_BYTES="${MAX_MEMORY_BYTES:-2147483648}"
OUT_DIR="${OUT_DIR:-/var/lib/edge-agent/soak}"
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
SAMPLES="$OUT_DIR/$RUN_ID.jsonl"
SUMMARY="$OUT_DIR/$RUN_ID.summary"

mkdir -p "$OUT_DIR"
start_restarts="$(systemctl show edge-agent -p NRestarts --value 2>/dev/null || echo 0)"
deadline=$(( $(date +%s) + DURATION_SEC ))
max_memory=0
max_rtsp=0
inactive_samples=0
samples=0

while [ "$(date +%s)" -lt "$deadline" ]; do
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  active=false
  if systemctl is-active --quiet edge-agent; then active=true; else inactive_samples=$((inactive_samples + 1)); fi
  memory="$(systemctl show edge-agent -p MemoryCurrent --value 2>/dev/null || echo 0)"
  case "$memory" in ''|'[not set]') memory=0;; esac
  rtsp="$(ss -tn 2>/dev/null | awk '$1=="ESTAB" && ($5 ~ /:554$/ || $5 ~ /:8554$/) {n++} END {print n+0}')"
  event_spool="$(find /var/lib/edge-agent/event-spool -name '*.event.json' 2>/dev/null | wc -l)"
  evidence_spool="$(find /var/lib/edge-agent/evidence/pending -name '*.json' 2>/dev/null | wc -l)"
  [ "$memory" -gt "$max_memory" ] && max_memory="$memory"
  [ "$rtsp" -gt "$max_rtsp" ] && max_rtsp="$rtsp"
  samples=$((samples + 1))
  printf '{"at":"%s","active":%s,"memory_bytes":%s,"rtsp_connections":%s,"event_spool":%s,"evidence_spool":%s}\n' \
    "$now" "$active" "$memory" "$rtsp" "$event_spool" "$evidence_spool" >> "$SAMPLES"
  sleep "$INTERVAL_SEC"
done

end_restarts="$(systemctl show edge-agent -p NRestarts --value 2>/dev/null || echo 0)"
result=PASS
[ "$inactive_samples" -gt 0 ] && result=FAIL
[ "$end_restarts" -ne "$start_restarts" ] && result=FAIL
[ "$max_memory" -gt "$MAX_MEMORY_BYTES" ] && result=FAIL
[ "$max_rtsp" -gt 2 ] && result=FAIL

cat > "$SUMMARY" <<EOF
result=$result
started_at=$STARTED_AT
finished_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
samples=$samples
inactive_samples=$inactive_samples
service_restarts_start=$start_restarts
service_restarts_end=$end_restarts
max_memory_bytes=$max_memory
max_memory_limit_bytes=$MAX_MEMORY_BYTES
max_upstream_rtsp_connections=$max_rtsp
samples_file=$SAMPLES
EOF

cat "$SUMMARY"
[ "$result" = PASS ]
