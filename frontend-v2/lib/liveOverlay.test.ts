import assert from "node:assert/strict";
import test from "node:test";
import { parseOverlayMessage } from "./liveOverlay";

test("a well-formed overlay message is accepted with defaults filled in", () => {
  const parsed = parseOverlayMessage(JSON.stringify({ frame_num: 7, objects: [], people: [{ bbox: [0, 0, 1, 1] }] }));
  assert.ok(parsed);
  assert.equal(parsed.frame_num, 7);
  assert.deepEqual(parsed.zones, []);
  assert.ok(Array.isArray(parsed.people));
});

test("malformed or hostile messages are dropped", () => {
  assert.equal(parseOverlayMessage("not json"), null);
  assert.equal(parseOverlayMessage(JSON.stringify([1, 2])), null);
  assert.equal(parseOverlayMessage(JSON.stringify({ objects: "x" })), null);
  assert.equal(parseOverlayMessage(new ArrayBuffer(4)), null);
  assert.equal(parseOverlayMessage("x".repeat(300 * 1024)), null);
});

import { overlayIsEmpty, shouldHoldOverlay } from "./liveOverlay";

test("an empty overlay right after a non-empty one is held; a real clear goes through", () => {
  const empty = { frame_num: 1, objects: [], zones: [], people: [] };
  const withPerson = { frame_num: 2, objects: [], zones: [], people: [{ bbox: [0, 0, 1, 1] }] };
  assert.equal(overlayIsEmpty(empty), true);
  assert.equal(overlayIsEmpty(withPerson), false);
  assert.equal(shouldHoldOverlay(empty, 200), true); // between two inferences
  assert.equal(shouldHoldOverlay(empty, 900), false); // nobody there for real
  assert.equal(shouldHoldOverlay(withPerson, 10), false); // fresh data is never held
});
