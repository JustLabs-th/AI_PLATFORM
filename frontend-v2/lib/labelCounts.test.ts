import assert from "node:assert/strict";
import test from "node:test";
import { countImageAnnotations, mergeLabelCounts } from "./labelCounts";

const labels = [
  { id: "a", name: "screw", color: "#111111" },
  { id: "b", name: "nut" },
];

test("mergeLabelCounts keeps palette order and shows zero-count labels", () => {
  const rows = mergeLabelCounts(labels, [{ label_id: "b", label_name: "nut", count: 3, image_count: 2 }]);
  assert.deepEqual(
    rows.map((r) => [r.name, r.count, r.imageCount]),
    [
      ["screw", 0, 0],
      ["nut", 3, 2],
    ]
  );
  assert.equal(rows[0].color, "#111111");
});

test("mergeLabelCounts appends labels missing from the palette, then Unlabeled", () => {
  const rows = mergeLabelCounts(labels, [
    { label_id: null, label_name: "", count: 2, image_count: 1 },
    { label_id: "gone", label_name: "bolt", count: 1, image_count: 1 },
    { label_id: "a", label_name: "screw", count: 4, image_count: 2 },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.labelId, r.name, r.count]),
    [
      ["a", "screw", 4],
      ["b", "nut", 0],
      ["gone", "bolt", 1],
      [null, "Unlabeled", 2],
    ]
  );
});

test("countImageAnnotations counts per label and hides labels not on the image", () => {
  const rows = countImageAnnotations(labels, [
    { label_id: "a" },
    { label_id: "a" },
    { label_id: "a" },
    { label_id: undefined },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.name, r.count]),
    [
      ["screw", 3],
      ["Unlabeled", 1],
    ]
  );
});

test("countImageAnnotations on an empty image returns nothing", () => {
  assert.deepEqual(countImageAnnotations(labels, []), []);
});
