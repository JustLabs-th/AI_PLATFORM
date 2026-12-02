import assert from "node:assert/strict";
import test from "node:test";
import type { DashboardWidget } from "./dashboardsApi";
import { cameraSlotCount, edgeCameraKeys, liveCameraLabel, liveWidgetsForEveryCamera, makeLiveWidgetsAuto, naturalCompare, slotOfCamera } from "./liveCameras";

const cam = (camera_key: string, enabled?: boolean) => ({ camera_key, enabled });
const unit3 = { id: "u3", cameras: [cam("cam10-u3"), cam("cam02-u3"), cam("cam01-u3"), cam("off", false)] };
const unit7 = { id: "u7", cameras: [cam("cam1"), cam("cam2")] };

test("cameras are numbered in natural order and exclude disabled ones", () => {
  assert.deepEqual(edgeCameraKeys(unit3), ["cam01-u3", "cam02-u3", "cam10-u3"]);
  assert.deepEqual(edgeCameraKeys({ cameras: [cam("b"), cam("a"), cam("a")] }), ["a", "b"]);
  assert.deepEqual(edgeCameraKeys({}), []);
});

test("the order matches the backend's: cam2 before cam10, case ignored, a shorter name first", () => {
  assert.ok(naturalCompare("cam2", "cam10") < 0);
  assert.ok(naturalCompare("Cam1", "cam2") < 0);
  assert.ok(naturalCompare("cam2", "cam02-curing") < 0);
  assert.deepEqual(["cam10", "cam2", "Cam1", "cam02-curing", "cam01-curing"].sort(naturalCompare), ["Cam1", "cam01-curing", "cam2", "cam02-curing", "cam10"]);
});

test("how many camera positions to offer", () => {
  assert.equal(cameraSlotCount([unit3, unit7]), 3);
  assert.equal(cameraSlotCount([]), 1);
  assert.equal(cameraSlotCount([{ cameras: [] }]), 1);
});

test("a camera's position is on the first Edge that has it", () => {
  assert.equal(slotOfCamera([unit7, unit3], "cam02-u3"), 2);
  assert.equal(slotOfCamera([unit7, unit3], "cam1"), 1);
  assert.equal(slotOfCamera([unit7, unit3], "nowhere"), null);
});

const live = (extra: Partial<DashboardWidget>): DashboardWidget => ({ id: "w", type: "live", title: "L", measure: "count", width: 4, ...extra });

test("fixed Live widgets become positions; others are untouched; an unknown camera is reported", () => {
  const widgets = [live({ id: "a", camera_key: "cam02-u3" }), live({ id: "b", camera_key: "ghost" }), live({ id: "c", camera_slot: 4 }), { ...live({ id: "d" }), type: "kpi" as const }];
  const out = makeLiveWidgetsAuto(widgets, [unit3]);
  assert.equal(out.converted, 1);
  assert.deepEqual(out.unresolved, ["ghost"]);
  assert.equal(out.widgets[0].camera_slot, 2);
  assert.equal(out.widgets[0].camera_key, undefined, "the fixed name is dropped");
  assert.equal(out.widgets[1].camera_key, "ghost");
  assert.equal(out.widgets[2], widgets[2]);
  assert.equal(out.widgets[3], widgets[3]);
  assert.equal(widgets[0].camera_key, "cam02-u3", "the input is not modified");
});

test("one Live widget per camera position", () => {
  let n = 0;
  const made = liveWidgetsForEveryCamera(3, () => `id-${++n}`);
  assert.deepEqual(made.map((w) => [w.id, w.camera_slot, w.title, w.type]), [["id-1", 1, "Camera 1", "live"], ["id-2", 2, "Camera 2", "live"], ["id-3", 3, "Camera 3", "live"]]);
  assert.equal(liveWidgetsForEveryCamera(0, () => "x").length, 0);
  assert.equal(liveWidgetsForEveryCamera(500, () => "x").length, 64);
});

test("labels", () => {
  assert.equal(liveCameraLabel({ camera_slot: 2 }), "Camera 2 of each Edge");
  assert.equal(liveCameraLabel({ camera_key: "cam01" }), "cam01");
  assert.equal(liveCameraLabel({}), "—");
});
