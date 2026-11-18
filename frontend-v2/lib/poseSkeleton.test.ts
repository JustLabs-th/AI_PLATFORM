import assert from "node:assert/strict";
import test from "node:test";
import { COCO17_BONES, parsePoseOverlayPeople, visibleBones, visibleJoints, type PoseKeypoint } from "./poseSkeleton";

const point = (x: number, y: number, c = 0.9): PoseKeypoint => [x, y, c];

test("a bone is drawn only when both ends are confident", () => {
  const keypoints: PoseKeypoint[] = Array.from({ length: 17 }, () => point(0.5, 0.5, 0.9));
  assert.equal(visibleBones(keypoints).length, COCO17_BONES.length);

  keypoints[5] = point(0.4, 0.4, 0.1); // left shoulder unsure: every bone touching it goes
  const touching = COCO17_BONES.filter(([a, b]) => a === 5 || b === 5).length;
  assert.equal(visibleBones(keypoints).length, COCO17_BONES.length - touching);
});

test("unsure joints are not drawn", () => {
  const keypoints: PoseKeypoint[] = [point(0.1, 0.1, 0.9), point(0.2, 0.2, 0.05)];
  assert.equal(visibleJoints(keypoints).length, 1);
});

test("overlay people from the Edge are validated, malformed ones dropped", () => {
  const good = { confidence: 0.9, bbox: [0.1, 0.2, 0.3, 0.4], in_zone: true, keypoints: [[0.1, 0.2, 0.9]] };
  const people = parsePoseOverlayPeople([good, { bbox: "nope", keypoints: [] }, null, { bbox: [0, 0, 1, 1] }]);
  assert.equal(people.length, 1);
  assert.equal(people[0].in_zone, true);
  assert.deepEqual(people[0].keypoints[0], [0.1, 0.2, 0.9]);
  assert.deepEqual(parsePoseOverlayPeople(undefined), []);
});

test("a bad keypoint keeps its index so the skeleton stays aligned", () => {
  const people = parsePoseOverlayPeople([{ bbox: [0, 0, 1, 1], keypoints: [[0.1, 0.1, 0.9], "bad", [0.3, 0.3, 0.9]] }]);
  assert.equal(people[0].keypoints.length, 3);
  assert.equal(visibleJoints(people[0].keypoints).length, 2);
});
