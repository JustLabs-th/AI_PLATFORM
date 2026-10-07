import assert from "node:assert/strict";
import test from "node:test";
import { cameraLiveStatus, statusColor } from "./monitoringDiagram";

test("cameras the Edge reports as streaming or connected are green", () => {
  assert.equal(statusColor("streaming"), "var(--color-success)");
  assert.equal(statusColor("connected"), "var(--color-success)");
  assert.equal(statusColor("online"), "var(--color-success)");
});

test("transient camera trouble is amber, no signal / offline is red, unknown is neutral", () => {
  for (const s of ["connecting", "reconnecting", "stalled"]) assert.equal(statusColor(s), "var(--color-warning)");
  for (const s of ["no_signal", "offline", "disabled"]) assert.equal(statusColor(s), "var(--color-error)");
  assert.equal(statusColor("configured"), "var(--color-base-content)");
  assert.equal(statusColor(undefined), "var(--color-base-content)");
});

test("a camera on an offline Edge is offline, not its last reported status", () => {
  assert.equal(cameraLiveStatus({ enabled: true, status: "connected" }, "offline"), "offline");
  assert.equal(cameraLiveStatus({ enabled: true, status: "streaming" }, undefined), "offline");
  assert.equal(cameraLiveStatus({ enabled: true, status: "streaming" }, "online"), "streaming");
});

test("disabled and unmapped cameras", () => {
  assert.equal(cameraLiveStatus({ enabled: false, status: "streaming" }, "online"), "disabled");
  assert.equal(cameraLiveStatus(undefined, "online"), undefined);
});
