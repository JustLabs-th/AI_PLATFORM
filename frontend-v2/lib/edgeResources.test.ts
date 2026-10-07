import assert from "node:assert/strict";
import test from "node:test";
import { formatPercent, formatUptime, loadTone, parseEdgeResources, temperatureTone } from "./edgeResources";

// Shape copied from a production heartbeat (edge-8gb-tl5, 2026-10-07).
const real = {
  hostname: "x",
  resources: {
    uptime_sec: 728130.25,
    cpu_percent: 50.5,
    disk_pressure: "ok",
    temperature_c: 80.25,
    ram_used_bytes: 2529325056,
    disk_used_bytes: 26158026752,
    ram_total_bytes: 16416088064,
    disk_total_bytes: 123887923200,
    disk_used_percent: 21.1,
  },
};

test("reads the heartbeat resources from an object or from base64 JSON", () => {
  const expected = {
    cpuPercent: 50.5,
    gpuPercent: undefined,
    ramUsedBytes: 2529325056,
    ramTotalBytes: 16416088064,
    diskUsedPercent: 21.1,
    temperatureC: 80.25,
    uptimeSec: 728130.25,
  };
  assert.deepEqual(parseEdgeResources(real), expected);
  assert.deepEqual(parseEdgeResources(btoa(JSON.stringify(real))), expected);
});

test("GPU shows when the agent reports it", () => {
  const meta = { resources: { ...real.resources, gpu_percent: 37 } };
  assert.equal(parseEdgeResources(meta)?.gpuPercent, 37);
});

test("an all-zero report (agent cannot read host stats) is treated as no data", () => {
  const zeros = {
    resources: { uptime_sec: 0, cpu_percent: 0, ram_used_bytes: 0, disk_used_bytes: 0, ram_total_bytes: 0, disk_total_bytes: 0, disk_used_percent: 0 },
  };
  assert.equal(parseEdgeResources(zeros), null);
});

test("missing or malformed meta is no data", () => {
  assert.equal(parseEdgeResources(undefined), null);
  assert.equal(parseEdgeResources("not base64 json"), null);
  assert.equal(parseEdgeResources({ hostname: "x" }), null);
  assert.equal(parseEdgeResources({ resources: { cpu_percent: "high", ram_total_bytes: -1 } }), null);
});

test("formatting and tones", () => {
  assert.equal(formatUptime(728130), "8d 10h");
  assert.equal(formatUptime(3700), "1h 1m");
  assert.equal(loadTone(50), "success");
  assert.equal(loadTone(80), "warning");
  assert.equal(loadTone(95), "error");
  assert.equal(temperatureTone(80.25), "warning");
  assert.equal(temperatureTone(56), "success");
});

test("percent formatting keeps one decimal below 10 %", () => {
  assert.equal(formatPercent(0.3), "0.3%");
  assert.equal(formatPercent(9.96), "10.0%");
  assert.equal(formatPercent(50.5), "51%");
});
