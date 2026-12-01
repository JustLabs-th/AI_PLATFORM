import assert from "node:assert/strict";
import { test } from "node:test";
import type { EventEvidence } from "./eventsApi";
import { EVIDENCE_POLL_MAX_MS, mergeEvidence, shouldPollEvidence } from "./mergeEvidence";

function ev(id: string, kind: EventEvidence["kind"], status: EventEvidence["status"], url?: string): EventEvidence {
  return { id, event_id: "e1", kind, status, content_type: "image/jpeg", size_bytes: 1, created_at: "", url };
}

test("ready item keeps its URL across polls", () => {
  const merged = mergeEvidence([ev("a", "snapshot", "ready", "u1")], [ev("a", "snapshot", "ready", "u2")]);
  assert.equal(merged[0].url, "u1");
});

test("processing item is replaced when it becomes ready", () => {
  const merged = mergeEvidence([ev("a", "snapshot", "processing")], [ev("a", "snapshot", "ready", "u2")]);
  assert.equal(merged[0].url, "u2");
});

test("new items are added and removed ones dropped", () => {
  const merged = mergeEvidence([ev("a", "snapshot", "ready", "u1")], [ev("b", "video", "ready", "v1")]);
  assert.deepEqual(merged.map((i) => i.id), ["b"]);
});

test("polling stops once a video is ready or time is up", () => {
  assert.equal(shouldPollEvidence([ev("a", "snapshot", "ready", "u")], 0), true);
  assert.equal(shouldPollEvidence([ev("v", "video", "ready", "u")], 0), false);
  assert.equal(shouldPollEvidence([], EVIDENCE_POLL_MAX_MS), false);
});
