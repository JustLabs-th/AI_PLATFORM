import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_EVENTS_PER_IMPORT,
  chunkEventIds,
  groupSkipped,
  imageIdsToPreAnnotate,
  mergeImportResults,
  toggleSelected,
  togglePage,
  skipReasonLabel,
  summarizeImport,
  type EventImportResult,
} from "./eventImport";

const result = (over: Partial<EventImportResult> = {}): EventImportResult => ({
  imported: [],
  existing: [],
  skipped: [],
  ...over,
});

test("chunkEventIds splits into request-sized groups and drops empty and repeated ids", () => {
  const ids = Array.from({ length: 250 }, (_, i) => `e${i}`);
  const chunks = chunkEventIds([...ids, "e3", ""]);
  assert.deepEqual(
    chunks.map((c) => c.length),
    [MAX_EVENTS_PER_IMPORT, MAX_EVENTS_PER_IMPORT, 50]
  );
  assert.equal(chunks.flat().length, 250);
  assert.deepEqual(chunkEventIds([]), []);
  assert.deepEqual(chunkEventIds(["a", "b", "c"], 2), [["a", "b"], ["c"]]);
});

test("mergeImportResults concatenates every list", () => {
  const merged = mergeImportResults([
    result({ imported: [{ event_id: "e1", image_id: "i1" }] }),
    result({
      existing: [{ event_id: "e2", image_id: "i2" }],
      skipped: [{ event_id: "e3", reason: "no_snapshot" }],
    }),
  ]);
  assert.equal(merged.imported.length, 1);
  assert.equal(merged.existing.length, 1);
  assert.equal(merged.skipped.length, 1);
});

test("summarizeImport only mentions non-empty parts", () => {
  assert.equal(summarizeImport(result()), "Nothing was imported");
  assert.equal(
    summarizeImport(
      result({
        imported: [{ event_id: "e1", image_id: "i1" }],
        skipped: [{ event_id: "e2", reason: "no_snapshot" }],
      })
    ),
    "1 added, 1 skipped"
  );
  assert.equal(
    summarizeImport(result({ existing: [{ event_id: "e1", image_id: "i1" }] })),
    "1 already in the dataset"
  );
});

test("groupSkipped counts by reason, largest group first, with readable labels", () => {
  const rows = groupSkipped(
    result({
      skipped: [
        { event_id: "a", reason: "no_snapshot" },
        { event_id: "b", reason: "event_not_found" },
        { event_id: "c", reason: "no_snapshot" },
        { event_id: "d", reason: "something_new" },
      ],
    })
  );
  assert.deepEqual(
    rows.map((r) => [r.reason, r.count]),
    [
      ["no_snapshot", 2],
      ["event_not_found", 1],
      ["something_new", 1],
    ]
  );
  assert.equal(skipReasonLabel("something_new"), "something_new");
  assert.match(skipReasonLabel("no_snapshot"), /snapshot/);
});

test("imageIdsToPreAnnotate never includes images imported earlier", () => {
  const ids = imageIdsToPreAnnotate(
    result({
      imported: [
        { event_id: "e1", image_id: "new-1" },
        { event_id: "e2", image_id: "new-2" },
      ],
      existing: [{ event_id: "e3", image_id: "old-1" }],
    })
  );
  assert.deepEqual(ids, ["new-1", "new-2"]);
});

test("toggleSelected adds, removes, never mutates its input and respects the cap", () => {
  const start = new Set(["a"]);
  const added = toggleSelected(start, "b");
  assert.deepEqual([...added].sort(), ["a", "b"]);
  assert.deepEqual([...start], ["a"]);
  assert.deepEqual([...toggleSelected(added, "a")], ["b"]);
  assert.deepEqual([...toggleSelected(new Set(["a", "b"]), "c", 2)].sort(), ["a", "b"]);
});

test("togglePage selects the whole page, then deselects it, and stops at the cap", () => {
  const page = ["p1", "p2", "p3"];
  const all = togglePage(new Set(["x"]), page);
  assert.deepEqual([...all].sort(), ["p1", "p2", "p3", "x"]);
  assert.deepEqual([...togglePage(all, page)], ["x"]);
  assert.deepEqual([...togglePage(new Set(["x"]), page, 3)].sort(), ["p1", "p2", "x"]);
  assert.deepEqual([...togglePage(new Set(["x"]), [])], ["x"]);
});
