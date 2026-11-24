import assert from "node:assert/strict";
import test from "node:test";
import { parseSsoFragment, ssoErrorMessage, ssoStartUrl } from "./ssoFragment";

const TICKET = "Ce5xgvTouE1HFHnB2-V3cOIH1FGOct9AKF8v1xhZDo4";

test("a ticket in the fragment is recognised, with or without the leading #", () => {
  assert.deepEqual(parseSsoFragment(`#sso_ticket=${TICKET}`), { kind: "ticket", ticket: TICKET });
  assert.deepEqual(parseSsoFragment(`sso_ticket=${TICKET}`), { kind: "ticket", ticket: TICKET });
});

test("a malformed ticket is an error, never passed on to the exchange call", () => {
  for (const bad of ["", "short", "a b c d e f g h i j k l m n o p q r s t u v", "x".repeat(200), "../../etc/passwd"]) {
    assert.deepEqual(parseSsoFragment(`#sso_ticket=${encodeURIComponent(bad)}`), { kind: "error", code: "failed" }, bad);
  }
});

test("known error codes map to their own message, unknown ones collapse to a generic failure", () => {
  for (const code of ["denied", "failed", "not_authorized", "not_registered", "conflict", "inactive"] as const) {
    assert.deepEqual(parseSsoFragment(`#sso_error=${code}`), { kind: "error", code });
    assert.ok(ssoErrorMessage(code).length > 10);
  }
  assert.deepEqual(parseSsoFragment("#sso_error=<script>alert(1)</script>"), { kind: "error", code: "failed" });
  assert.deepEqual(parseSsoFragment("#sso_error=__proto__"), { kind: "error", code: "failed" });
  assert.deepEqual(parseSsoFragment("#sso_error=constructor"), { kind: "error", code: "failed" });
});

test("a page with no SSO fragment is left alone", () => {
  for (const hash of ["", "#", "#section", "#other=1", "#ticket=" + TICKET]) {
    assert.equal(parseSsoFragment(hash), null, hash);
  }
});

test("a ticket wins over an error, and the error text is never HTML", () => {
  assert.equal(parseSsoFragment(`#sso_error=failed&sso_ticket=${TICKET}`)?.kind, "ticket");
  for (const code of ["denied", "failed", "not_authorized", "not_registered", "conflict", "inactive"] as const) {
    assert.doesNotMatch(ssoErrorMessage(code), /[<>]/);
  }
});

test("the start URL carries the encoded return location and nothing else", () => {
  assert.equal(
    ssoStartUrl("https://ai.example/api/ai", "https://app.example"),
    "https://ai.example/api/ai/v1/auth/sso/start?return_to=https%3A%2F%2Fapp.example%2F",
  );
});
