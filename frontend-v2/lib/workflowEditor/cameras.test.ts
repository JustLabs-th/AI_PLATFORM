import assert from "node:assert/strict";
import test from "node:test";
import {
  assignNodeKeys,
  camerasProblems,
  DEFAULT_CAMERAS_SETTINGS,
  mergeEdgeCameras,
  readCamerasConfig,
  toCamerasConfig,
} from "./cameras";

const edge = [
  { id: "id-a", camera_key: "a", name: "Cam A", status: "streaming" },
  { id: "id-b", camera_key: "b", status: "idle" },
  { id: "id-c", camera_key: "c", enabled: false },
];

test("an unconfigured node reads as defaults with no cameras", () => {
  assert.deepEqual(readCamerasConfig(undefined), { settings: DEFAULT_CAMERAS_SETTINGS, cameras: [] });
  assert.deepEqual(readCamerasConfig({}), { settings: DEFAULT_CAMERAS_SETTINGS, cameras: [] });
});

test("settings are read tolerantly and clamped", () => {
  const { settings } = readCamerasConfig({ settings: { fps: 500, transport: "udp", reconnect_delay_sec: -2, reconnect: false } });
  assert.deepEqual(settings, { fps: 60, transport: "udp", reconnect_delay_sec: 3, reconnect: false });
  assert.equal(readCamerasConfig({ settings: { transport: "carrier-pigeon" } }).settings.transport, "tcp");
});

test("malformed camera entries are dropped", () => {
  const { cameras } = readCamerasConfig({ cameras: [null, 5, {}, { camera_key: "" }, { camera_key: "a", enabled: true, node_key: "camera-1", zones: [{}] }, { camera_key: "b" }] });
  assert.deepEqual(cameras, [
    { camera_key: "a", enabled: true, node_key: "camera-1", zones: [{}] },
    { camera_key: "b", enabled: false },
  ]);
});

test("every Edge camera gets a row; a new one is switched off; the Edge's order wins", () => {
  const rows = mergeEdgeCameras([{ camera_key: "b", enabled: true, node_key: "camera-1", zones: [{}] }], edge);
  assert.deepEqual(rows.map((r) => [r.camera_key, r.enabled, r.onEdge, r.edgeCameraId]), [
    ["a", false, true, "id-a"],
    ["b", true, true, "id-b"],
  ]);
  assert.equal(rows[0].name, "Cam A");
  assert.equal(rows[1].node_key, "camera-1");
});

test("a camera the Edge disabled is hidden unless the node already has it", () => {
  assert.ok(!mergeEdgeCameras([], edge).some((r) => r.camera_key === "c"));
  assert.ok(mergeEdgeCameras([{ camera_key: "c", enabled: true }], edge).some((r) => r.camera_key === "c"));
});

test("a camera the Edge no longer reports stays visible, flagged", () => {
  const rows = mergeEdgeCameras([{ camera_key: "gone", enabled: true, node_key: "camera-3" }], edge);
  const gone = rows.find((r) => r.camera_key === "gone");
  assert.equal(gone?.onEdge, false);
  assert.equal(gone?.node_key, "camera-3");
  assert.equal(rows[rows.length - 1].camera_key, "gone");
});

test("node keys: smallest free, never reused, disabled cameras get none", () => {
  const rows = assignNodeKeys([
    { camera_key: "a", enabled: true },
    { camera_key: "b", enabled: false, node_key: "camera-2" },
    { camera_key: "c", enabled: true },
    { camera_key: "d", enabled: false },
  ]);
  assert.deepEqual(rows.map((r) => r.node_key), ["camera-1", "camera-2", "camera-3", undefined]);
});

test("node keys skip keys other nodes use, and existing keys are never changed", () => {
  const rows = assignNodeKeys([{ camera_key: "a", enabled: true }, { camera_key: "z", enabled: true, node_key: "camera-9" }], ["camera-1"]);
  assert.deepEqual(rows.map((r) => r.node_key), ["camera-2", "camera-9"]);
  assert.deepEqual(assignNodeKeys(rows), rows);
});

test("the stored config keeps zones of switched-off cameras and drops pure clutter", () => {
  const stored = toCamerasConfig(DEFAULT_CAMERAS_SETTINGS, [
    { camera_key: "a", enabled: false, node_key: "camera-1", zones: [{ id: "z" }] },
    { camera_key: "b", enabled: false },
    { camera_key: "c", enabled: true, node_key: "camera-2" },
  ]);
  assert.deepEqual(stored.cameras, [
    { camera_key: "a", enabled: false, node_key: "camera-1", zones: [{ id: "z" }] },
    { camera_key: "c", enabled: true, node_key: "camera-2", zones: [] },
  ]);
});

test("problems: nothing switched on, or a switched-on camera the Edge lost", () => {
  assert.equal(camerasProblems({ cameras: [] }, edge).length, 1);
  assert.equal(camerasProblems({ cameras: [{ camera_key: "a", enabled: false }] }, edge).length, 1);
  assert.deepEqual(camerasProblems({ cameras: [{ camera_key: "a", enabled: true, node_key: "camera-1" }] }, edge), []);
  const lost = camerasProblems({ cameras: [{ camera_key: "x", enabled: true, node_key: "camera-1" }] }, edge);
  assert.equal(lost.length, 1);
  assert.match(lost[0], /not on this Edge/);
});
