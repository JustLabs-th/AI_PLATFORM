import assert from "node:assert/strict";
import test from "node:test";
import type { Node } from "@xyflow/react";
import { NODE_Z_INDEX, ZONE_Z_INDEX, layerOf, rectOf } from "./monitoringZones";

type N = Node<Record<string, unknown>>;

test("zones always stack behind other nodes, whatever was saved", () => {
  assert.equal(layerOf({ id: "zone:a", type: "zone", position: { x: 0, y: 0 }, data: {}, zIndex: 50 } as N), ZONE_Z_INDEX);
  assert.equal(layerOf({ id: "asset:a", type: "asset", position: { x: 0, y: 0 }, data: {} } as N), NODE_Z_INDEX);
  assert.equal(layerOf({ id: "asset:b", type: "asset", position: { x: 0, y: 0 }, data: {}, zIndex: -10 } as N), NODE_Z_INDEX);
  assert.equal(layerOf({ id: "asset:c", type: "asset", position: { x: 0, y: 0 }, data: {}, zIndex: 20 } as N), 20);
});

test("rectOf prefers measured size, then style size, then a default", () => {
  const base = { id: "n", position: { x: 5, y: 6 }, data: {} };
  assert.deepEqual(rectOf({ ...base, measured: { width: 100, height: 40 }, style: { width: 1, height: 1 } } as N), { x: 5, y: 6, width: 100, height: 40 });
  assert.deepEqual(rectOf({ ...base, style: { width: 900, height: 600 } } as N), { x: 5, y: 6, width: 900, height: 600 });
  assert.deepEqual(rectOf(base as N), { x: 5, y: 6, width: 230, height: 60 });
});
