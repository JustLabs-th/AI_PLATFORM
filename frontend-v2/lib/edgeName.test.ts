import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_EDGE_NAME_LENGTH, normalizeEdgeName } from "./edgeName";

test("trims and accepts an ordinary name", () => {
  assert.equal(normalizeEdgeName("  Line 3 – Curing  "), "Line 3 – Curing");
});

test("rejects empty, whitespace-only and control-character names", () => {
  for (const bad of ["", "   ", "a\nb", "a\tb", "a\u0000b", "a\u007fb"]) {
    assert.equal(normalizeEdgeName(bad), null, JSON.stringify(bad));
  }
});

test("counts characters, not UTF-16 units or bytes", () => {
  assert.equal(normalizeEdgeName("ก".repeat(MAX_EDGE_NAME_LENGTH)), "ก".repeat(MAX_EDGE_NAME_LENGTH));
  assert.equal(normalizeEdgeName("😀".repeat(MAX_EDGE_NAME_LENGTH)), "😀".repeat(MAX_EDGE_NAME_LENGTH));
  assert.equal(normalizeEdgeName("a".repeat(MAX_EDGE_NAME_LENGTH + 1)), null);
});
