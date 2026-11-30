import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDeployWeeks, levelFor, totalDeploys } from "./deployHeatmap";

const today = new Date(2026, 10, 26, 15, 0, 0); // Thu 26 Nov 2026, local

test("levelFor steps 0, 1, 2, 3-4, 5+", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(levelFor), [0, 1, 2, 3, 3, 4, 4]);
});

test("weeks start on Sunday, end today, and span about a year", () => {
  const weeks = buildDeployWeeks([], today);
  assert.equal(weeks[0][0].date.getDay(), 0);
  const last = weeks[weeks.length - 1];
  assert.equal(last[last.length - 1].date.getDate(), 26);
  assert.ok(weeks.length >= 52 && weeks.length <= 54);
});

test("counts deployments per local day and ignores bad or future timestamps", () => {
  const weeks = buildDeployWeeks(
    [
      new Date(2026, 10, 26, 9, 0).toISOString(),
      new Date(2026, 10, 26, 18, 0).toISOString(),
      new Date(2026, 10, 25, 23, 59).toISOString(),
      "not a date",
      new Date(2027, 0, 1).toISOString(),
      new Date(2024, 0, 1).toISOString(), // older than the window
    ],
    today
  );
  const flat = weeks.flat();
  assert.equal(flat.find((d) => d.date.getDate() === 26 && d.date.getMonth() === 10 && d.date.getFullYear() === 2026)?.count, 2);
  assert.equal(flat.find((d) => d.date.getDate() === 25 && d.date.getMonth() === 10 && d.date.getFullYear() === 2026)?.count, 1);
  assert.equal(totalDeploys(weeks), 3);
});
