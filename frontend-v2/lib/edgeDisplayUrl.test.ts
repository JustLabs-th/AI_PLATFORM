import assert from "node:assert/strict";
import test from "node:test";
import { edgeDisplayUrl, edgesShowingDashboard } from "./edgeDisplayUrl";

test("network: the Edge's own IPv4 address", () => {
  assert.equal(edgeDisplayUrl("network", "192.168.81.230", "tianyan.ai"), "http://192.168.81.230:9090/display");
  assert.equal(edgeDisplayUrl("network", " 10.0.0.5 ", "x"), "http://10.0.0.5:9090/display");
});

test("network: an IPv6 address is bracketed", () => {
  assert.equal(edgeDisplayUrl("network", "fe80::1", "x"), "http://[fe80::1]:9090/display");
});

test("network: anything that is not an IP address is refused (the value is untrusted)", () => {
  for (const bad of [undefined, null, "", "   ", "999.1.1.1", "1.2.3", "host.example.com", "1.2.3.4/evil", "1.2.3.4@evil.com", "javascript:alert(1)", "1.2.3.4:80", "a".repeat(60)]) {
    assert.equal(edgeDisplayUrl("network", bad, "x"), null, String(bad));
  }
});

test("location: the host this page was opened from", () => {
  assert.equal(edgeDisplayUrl("location", null, "tianyan.ai"), "http://tianyan.ai:9090/display");
  assert.equal(edgeDisplayUrl("location", null, "192.168.100.6"), "http://192.168.100.6:9090/display");
  assert.equal(edgeDisplayUrl("location", null, "localhost"), "http://localhost:9090/display");
  assert.equal(edgeDisplayUrl("location", null, "[::1]"), "http://[::1]:9090/display");
});

test("location: a host that is not a plain host name is refused", () => {
  for (const bad of ["", "a b", "evil.com/x", "evil.com?x", "a@b.com", "-bad.com", "bad-.com"]) {
    assert.equal(edgeDisplayUrl("location", null, bad), null, bad);
  }
});

test("loopback is always 127.0.0.1", () => {
  assert.equal(edgeDisplayUrl("loopback", undefined, ""), "http://127.0.0.1:9090/display");
});

const edges = [{ id: "a" }, { id: "b" }, { id: "c" }];

test("a dashboard that is not shown on Edge lists no Edge", () => {
  assert.deepEqual(edgesShowingDashboard(edges, undefined), []);
  assert.deepEqual(edgesShowingDashboard(edges, { enabled: false, edge_ids: ["a"] }), []);
});

test("enabled with no Edge picked lists every Edge of the project", () => {
  assert.deepEqual(edgesShowingDashboard(edges, { enabled: true }), edges);
  assert.deepEqual(edgesShowingDashboard(edges, { enabled: true, edge_ids: [] }), edges);
});

test("enabled with Edges picked lists only those, in the project's order; unknown ids are ignored", () => {
  assert.deepEqual(edgesShowingDashboard(edges, { enabled: true, edge_ids: ["c", "a", "zzz"] }).map((e) => e.id), ["a", "c"]);
});
