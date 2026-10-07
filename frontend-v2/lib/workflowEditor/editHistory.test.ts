import assert from "node:assert/strict";
import test from "node:test";
import { COALESCE_MS, HISTORY_LIMIT, emptyHistory, recordEdit, redoEdit, undoEdit } from "./editHistory";

test("undo restores the state before each edit, redo replays it", () => {
  let h = emptyHistory<string>();
  h = recordEdit(h, "a", "add:1", 0);
  h = recordEdit(h, "b", "add:2", 10);
  // current is "c"
  const u1 = undoEdit(h, "c");
  assert.equal(u1?.state, "b");
  const u2 = undoEdit(u1!.history, "b");
  assert.equal(u2?.state, "a");
  assert.equal(undoEdit(u2!.history, "a"), null);
  const r1 = redoEdit(u2!.history, "a");
  assert.equal(r1?.state, "b");
  const r2 = redoEdit(r1!.history, "b");
  assert.equal(r2?.state, "c");
  assert.equal(redoEdit(r2!.history, "c"), null);
});

test("a burst of same-key edits is one undo step; a pause or another key starts a new one", () => {
  let h = emptyHistory<string>();
  h = recordEdit(h, "", "code", 0);
  h = recordEdit(h, "p", "code", 200);
  h = recordEdit(h, "pr", "code", 400);
  assert.equal(h.past.length, 1);
  h = recordEdit(h, "pri", "code", 400 + COALESCE_MS);
  assert.equal(h.past.length, 2);
  h = recordEdit(h, "prin", "config:n1", 400 + COALESCE_MS + 10);
  assert.equal(h.past.length, 3);
  assert.deepEqual(h.past, ["", "pri", "prin"]);
});

test("a new edit after undo clears redo, and undo never coalesces into the next edit", () => {
  let h = emptyHistory<string>();
  h = recordEdit(h, "a", "code", 0);
  const u = undoEdit(h, "b")!;
  assert.equal(u.history.future.length, 1);
  h = recordEdit(u.history, "a", "code", 10);
  assert.equal(h.future.length, 0);
  assert.equal(h.past.length, 1);
});

test("history keeps at most HISTORY_LIMIT steps, dropping the oldest", () => {
  let h = emptyHistory<number>();
  for (let i = 0; i < HISTORY_LIMIT + 5; i++) h = recordEdit(h, i, `add:${i}`, i);
  assert.equal(h.past.length, HISTORY_LIMIT);
  assert.equal(h.past[0], 5);
});
