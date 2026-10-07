import assert from "node:assert/strict";
import test from "node:test";
import { decodeMetrics, toLearningCurve } from "./metrics";

test("decodeMetrics reads object, JSON string and base64 JSON", () => {
  assert.deepEqual(decodeMetrics({ mAP50: 0.5 }), { mAP50: 0.5 });
  assert.deepEqual(decodeMetrics('{"mAP50":0.5}'), { mAP50: 0.5 });
  assert.deepEqual(decodeMetrics(btoa('{"mAP50":0.5}')), { mAP50: 0.5 });
  assert.equal(decodeMetrics("not json"), null);
  assert.equal(decodeMetrics([1, 2]), null);
});

test("toLearningCurve sorts by epoch and keeps only known numeric keys", () => {
  const curve = toLearningCurve([
    { epoch: 2, metrics: { epoch: 2, epochs: 3, mAP50: 0.4, loss: 1.2, junk: "x" } },
    { epoch: 1, metrics: btoa(JSON.stringify({ mAP50: 0.1, loss: 2.0, val_loss: 2.5 })) },
  ]);
  assert.deepEqual(curve, [
    { epoch: 1, mAP50: 0.1, loss: 2.0, val_loss: 2.5 },
    { epoch: 2, mAP50: 0.4, loss: 1.2 },
  ]);
});

test("toLearningCurve falls back to the snapshot epoch and dedupes repeats (last wins)", () => {
  const curve = toLearningCurve([
    { metrics: { epoch: 1, mAP50: 0.1 } },
    { epoch: 1, metrics: { mAP50: 0.2 } },
  ]);
  assert.deepEqual(curve, [{ epoch: 1, mAP50: 0.2 }]);
});

test("toLearningCurve drops rows without an epoch, a decodable snapshot, or any plottable value", () => {
  const curve = toLearningCurve([
    { metrics: { mAP50: 0.3 } },
    { epoch: 1, metrics: "garbage" },
    { epoch: 2, metrics: { epochs: 10 } },
    { epoch: 3, metrics: { mAP50: Number.NaN, loss: "1.0" } },
  ]);
  assert.deepEqual(curve, []);
});
