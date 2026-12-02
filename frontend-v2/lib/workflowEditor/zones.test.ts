import assert from "node:assert/strict";
import test from "node:test";
import { activeZoneIndex, centroid, incompleteZones, zonePointCount } from "./zones";

test("the label sits at the mean of the points; no points means no label", () => {
  assert.deepEqual(centroid([[0, 0], [1, 0], [1, 1], [0, 1]]), [0.5, 0.5]);
  assert.equal(centroid([]), null);
  assert.equal(centroid(undefined), null);
});

test("a zone needs three points", () => {
  const zones = [
    { id: "a", name: "A", polygon: [[0, 0], [1, 0], [1, 1]] },
    { id: "b", name: "B", polygon: [[0, 0], [1, 0]] },
    { id: "c", name: "C", polygon: [] },
    { id: "d", name: "D" },
  ];
  assert.deepEqual(incompleteZones(zones).map((z) => z.id), ["b", "c", "d"]);
  assert.equal(zonePointCount(zones[3]), 0);
});

test("the active zone stays while it exists, else it is the last one, else none", () => {
  const zones = [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }];
  assert.equal(activeZoneIndex(zones, "b"), 1);
  assert.equal(activeZoneIndex(zones, "gone"), 2);
  assert.equal(activeZoneIndex(zones, null), 2);
  assert.equal(activeZoneIndex([], "a"), -1);
  assert.equal(activeZoneIndex(zones.slice(0, 2), "c"), 1, "removing the active zone falls back to the last");
});
