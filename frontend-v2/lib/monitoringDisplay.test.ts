import assert from "node:assert/strict";
import test from "node:test";
import type { Node } from "@xyflow/react";
import { deriveDisplayNodes, type DisplayContext } from "./monitoringDisplay";

type N = Node<Record<string, unknown>>;
const ctx = (mode: "edit" | "monitor" = "edit"): DisplayContext => ({
  mode,
  fleet: [{ id: "e1", edge_key: "k", name: "edge-a", edge_model: "", device_type: "x", status: "online", access_status: "active", cameras: [] }],
  cameras: [],
  hosts: [],
  hostsConfigured: false,
  hostsError: "",
  workers: [],
  workerDevices: {},
  loadedAt: 0,
});
const asset = (id: string, extra: Record<string, unknown> = {}): N => ({
  id, type: "asset", position: { x: 0, y: 0 }, data: { assetType: "server", label: id, ...extra },
});

test("unchanged nodes keep the same display object; only the moved node is rebuilt", () => {
  const c = ctx();
  const nodes = [asset("a"), asset("b"), asset("edge", { assetType: "edge", resourceId: "e1" })];
  const first = deriveDisplayNodes(nodes, c);
  const moved = [nodes[0], { ...nodes[1], position: { x: 50, y: 0 } }, nodes[2]];
  const second = deriveDisplayNodes(moved, c);
  assert.equal(second[0], first[0]);
  assert.notEqual(second[1], first[1]);
  assert.equal(second[2], first[2]);
  assert.equal(second[2].data.label, "edge-a");
  assert.equal(second[2].data.liveStatus, "online");
});

test("a new context (mode or live data) rebuilds every node", () => {
  const nodes = [asset("a")];
  const edit = deriveDisplayNodes(nodes, ctx("edit"));
  const monitor = deriveDisplayNodes(nodes, ctx("monitor"));
  assert.notEqual(monitor[0], edit[0]);
  assert.equal(monitor[0].draggable, false);
  assert.equal(monitor[0].data.editorMode, "monitor");
  assert.equal(edit[0].draggable, true);
});

test("zones stack behind; the saved node object is never mutated", () => {
  const zone: N = { id: "zone:z", type: "zone", position: { x: 0, y: 0 }, data: {}, zIndex: 50 };
  const [out] = deriveDisplayNodes([zone], ctx());
  assert.equal(out.zIndex, -10);
  assert.equal(zone.zIndex, 50);
  assert.equal((zone.data as Record<string, unknown>).editorMode, undefined);
});
