import assert from "node:assert/strict";
import test from "node:test";
import { deploymentEdgeLabel, relativeTime } from "./deploymentLabels";

const UUID = "5907ed78-03ec-42d7-a00f-dd63dcc4e4d9";

test("a live Edge is shown by name, then by key", () => {
  assert.equal(deploymentEdgeLabel({ name: "1268F6J", edge_key: "1268f6j" }, UUID), "1268F6J");
  assert.equal(deploymentEdgeLabel({ name: "  ", edge_key: "1268f6j" }, UUID), "1268f6j");
  assert.equal(deploymentEdgeLabel({ edge_key: "mixing-6" }, UUID), "mixing-6");
});

test("a deployment whose Edge is gone never prints the whole UUID", () => {
  const label = deploymentEdgeLabel(undefined, UUID);
  assert.equal(label, "Removed Edge (5907ed78)");
  assert.ok(!label.includes("03ec"));
  assert.equal(deploymentEdgeLabel({ name: "", edge_key: null }, UUID), "Removed Edge (5907ed78)");
});

test("relative time buckets", () => {
  const now = Date.parse("2026-11-24T10:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  assert.equal(relativeTime(undefined, now), "");
  assert.equal(relativeTime(ago(20_000), now), "just now");
  assert.equal(relativeTime(ago(13 * 60_000), now), "13m ago");
  assert.equal(relativeTime(ago(3 * 3_600_000), now), "3h ago");
  assert.equal(relativeTime(ago(6 * 86_400_000), now), "6d ago");
});
