#!/bin/bash
# Silent camera loss (cable pulled / AP dead): no EOS, no TCP FIN — the stream
# just stops. Recovery must come from the stall detector, a different code path
# from the EOS-driven reconnect already covered by verify_ingest_reconnect.sh.
# Simulated by blackholing the camera's packets, which is what the device sees.
#
#   CAM_IP=<camera-ip> [CAM_PATH=/profile1] tools/verify_ingest_silent_loss.sh
#
# Needs sudo for one temporary iptables DROP rule scoped to the camera's
# address; it is removed on every exit path, including interrupts.
set -u
BIN=${BIN:-/usr/local/bin/ai-edge-ingest-manager}
CAM_IP=${CAM_IP:?set CAM_IP to the camera address}
URI="rtsp://$CAM_IP:554${CAM_PATH:-/profile1}"
OUT=/tmp/silentdrop
rm -rf "$OUT"; mkdir -p "$OUT"

unblock() { sudo iptables -D INPUT -s "$CAM_IP" -j DROP 2>/dev/null; }
cleanup() {
  unblock
  [ -n "${MGR:-}" ] && kill "$MGR" 2>/dev/null
  exec 3>&- 2>/dev/null
  wait 2>/dev/null
}
trap cleanup EXIT

mkfifo "$OUT/ctl"
$BIN <"$OUT/ctl" >"$OUT/mgr.out" 2>"$OUT/mgr.err" &
MGR=$!
exec 3>"$OUT/ctl"
sleep 2
send() { echo "$1" >&3; }
sessions() { ss -tnp 2>/dev/null | grep ESTAB | grep "$CAM_IP:554" | grep -c "pid=$MGR," ; }

FAILED=0
send "{\"op\":\"add_camera\",\"camera_key\":\"cam-1\",\"uri\":\"$URI\",\"latency_ms\":200,\"source_id\":0}"
send '{"op":"add_branch","deployment_id":"dep-a","cameras":["cam-1"]}'
sleep 15
if [ "$(sessions)" = "1" ] && grep -q '"decoding":true' "$OUT/mgr.out"; then
  echo "PASS  baseline: 1 session, decoding"
else
  echo "FAIL  baseline not reached"; FAILED=1
fi

echo "--- blackholing the camera (no FIN, no EOS) ---"
sudo iptables -I INPUT -s "$CAM_IP" -j DROP
sleep 45
if grep -q '"state":"stalled"\|"state":"reconnecting"' "$OUT/mgr.out"; then
  echo "PASS  stall detector noticed the silent loss"
else
  echo "FAIL  silent loss went undetected"; FAILED=1
fi
if kill -0 "$MGR" 2>/dev/null; then echo "PASS  process survived the silent loss"
else echo "FAIL  process died on silent camera loss"; FAILED=1; fi

echo "--- restoring the camera ---"
unblock
sleep 45
LAST=$(grep '"type":"ingest_stats"' "$OUT/mgr.out" | tail -1)
if echo "$LAST" | grep -q '"state":"streaming"' && echo "$LAST" | grep -q '"decoding":true'; then
  echo "PASS  recovered: streaming and decoding again"
else
  echo "FAIL  did not recover: $LAST"; FAILED=1
fi
[ "$(sessions)" = "1" ] && echo "PASS  exactly 1 RTSP session after recovery" \
  || { echo "FAIL  session count after recovery: $(sessions)"; FAILED=1; }
BUILDS=$(grep -c 'shared decode ready' "$OUT/mgr.err")
RELEASES=$(grep -c 'shared decode released' "$OUT/mgr.err")
if [ "$BUILDS" = "1" ] && [ "$RELEASES" = "0" ]; then
  echo "PASS  decode untouched across the outage (built=$BUILDS released=$RELEASES)"
else
  echo "FAIL  decode was rebuilt (built=$BUILDS released=$RELEASES)"; FAILED=1
fi
echo "--- reconnect count ---"
echo "$LAST" | grep -oE '"reconnects":[0-9]+'

send '{"op":"shutdown"}'
sleep 2
echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
