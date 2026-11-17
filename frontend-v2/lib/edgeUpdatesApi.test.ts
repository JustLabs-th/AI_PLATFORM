import assert from "node:assert/strict";
import test from "node:test";
import { compareEdgeVersions, isUpdateActive, type EdgeUpdateJob } from "./edgeUpdatesApi";

test("versions are compared numerically across minor and patch boundaries", () => {
  assert.ok(compareEdgeVersions("1.10.0", "1.9.42") > 0);
  assert.ok(compareEdgeVersions("1.9.42", "1.9.9") > 0);
  assert.ok(compareEdgeVersions("1.9.40", "1.9.42") < 0);
  assert.equal(compareEdgeVersions("dev", "1.9.42"), 0);
});

test("deferred and unverified jobs prevent a duplicate update request", () => {
  for (const state of ["queued", "deferred", "downloading", "verifying", "installed_unverified"]) {
    assert.equal(isUpdateActive({ state } as EdgeUpdateJob), true);
  }
  for (const state of ["succeeded", "failed", "rolled_back"]) {
    assert.equal(isUpdateActive({ state } as EdgeUpdateJob), false);
  }
});
