# Session Checkpoint — 2026-08-26

## Current topology

- Frontend: `192.168.100.6:3001` (external app URL is managed through the gateway).
- Backend/API gateway: `192.168.100.9`.
- Edge `mixing-6`: `192.168.89.226`, Jetson 8 GB, JetPack 6.2.1 / DeepStream 7.1 / TensorRT 10.3.
- Edge service: `edge-agent` with shared single-ingest DeepStream runtime.
- Current Edge camera config contains only the real camera `order-cam1`; replay camera was removed.
- Kepware IoT Gateway: `https://10.88.54.2:39320`.

## Working flow

1. DeepStream ingests camera streams and runs TensorRT inference/tracking.
2. Python metadata logic receives tracked zone metadata.
3. Variables maintain ROI track state between events.
4. HTTP node writes the current result to Kepware.
5. EventLog is emitted only when a threshold is reached, with evidence requested.

## Current workflow logic

- Classes: `chemical`, `chemical-powder`, `powder`.
- `chemical >= 1` → NG / PLC value `1`.
- `chemical-powder >= 1` → NG / PLC value `1`.
- `powder >= 3` → NG / PLC value `2`.
- Otherwise PLC value `0`.
- Event evidence: snapshot, object crop, video before/after 5 seconds.

## Important configuration

HTTP node `http-1` must use:

```text
Base URL: https://10.88.54.2:39320
Path: /iotgateway/write
Method: POST
Authentication: None (Kepware login disabled)
Content-Type: application/json
```

Payload:

```json
[{"id":"BB_006.167.D5553","v":0}]
```

The tag was last verified as `0` via Kepware read API.

## Edge runtime status

- DeepStream branch attach and TensorRT engine deserialization are working.
- Real camera `order-cam1` has streamed successfully.
- The replay camera was removed from `/var/lib/edge-agent/config.json` and the agent was restarted.
- Edge Agent versions installed during troubleshooting reached `1.9.9` binary build.
- Python tool protocol logs were moved to stderr so stdout remains NDJSON-only.
- HTTP tool supports `json=` and has urllib fallback when `httpx` is unavailable.
- urllib direct LAN proxy bypass was added.

## Known caveat

If the workflow sends HTTP to an old backend URL, logs show `HTTP 404`. If the deployment branch appears to timeout, check Edge journal for `attached branch`; previous incidents were stale/retried deployment state, while the native branch itself attached successfully.

## Useful checks

```bash
journalctl -u edge-agent -f -n 100
systemctl status edge-agent --no-pager -l
```

Kepware read check:

```text
GET https://10.88.54.2:39320/iotgateway/read?ids=BB_006.167.D5553
```
