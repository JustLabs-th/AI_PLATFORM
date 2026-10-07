import assert from "node:assert/strict";
import test from "node:test";
import { GUIDE_THRESHOLD, snapToGuides } from "./monitoringHelperLines";

const other = { x: 100, y: 100, width: 200, height: 50 }; // x anchors 100/200/300, y anchors 100/125/150

test("a node near another's left edge snaps onto it and reports a vertical guide", () => {
  const snap = snapToGuides({ x: 104, y: 400, width: 80, height: 40 }, [other]);
  assert.equal(snap.x, 100);
  assert.equal(snap.vertical, 100);
  assert.equal(snap.y, 400);
  assert.equal(snap.horizontal, undefined);
});

test("the closest anchor wins: an exact center match beats a near edge match", () => {
  // moving anchors 403/433/463 vs target 400/433/466 — edges are 3 off, centers 0 off.
  const snap = snapToGuides({ x: 403, y: 0, width: 60, height: 40 }, [{ x: 400, y: 300, width: 66, height: 40 }]);
  assert.equal(snap.x, 403);
  assert.equal(snap.vertical, 433);
});

test("both axes snap independently (top edge + right edge)", () => {
  const snap = snapToGuides({ x: 222, y: 97, width: 80, height: 40 }, [other]);
  assert.equal(snap.x, 220); // right 302 → 300
  assert.equal(snap.vertical, 300);
  assert.equal(snap.y, 100); // top 97 → 100
  assert.equal(snap.horizontal, 100);
});

test("nothing within the threshold leaves the node where it is", () => {
  const far = GUIDE_THRESHOLD + 1;
  const snap = snapToGuides({ x: 300 + far, y: 150 + far, width: 0, height: 0 }, [other]);
  assert.deepEqual(snap, { x: 300 + far, y: 150 + far, vertical: undefined, horizontal: undefined });
});

test("no other nodes means no snapping", () => {
  assert.deepEqual(snapToGuides({ x: 5, y: 5, width: 10, height: 10 }, []), {
    x: 5,
    y: 5,
    vertical: undefined,
    horizontal: undefined,
  });
});
