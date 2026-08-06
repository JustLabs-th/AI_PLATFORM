# Project Working Rules

These rules apply to every change in this repository.

## Required Planning Workflow

1. Read `CLAUDE.md` completely before making architectural or implementation decisions.
2. Read `plan.md` completely before starting work.
3. Identify the active plan item that matches the user's request.
4. Keep the implementation within that item's scope unless the user explicitly changes direction.
5. Follow the clean architecture and Definition of Done in `CLAUDE.md`.
6. After completing and verifying the work, update `plan.md` in the same change.

Verification is not the last step of this list — see `Verification` below for what counts as
verified. Do not report work as done until it meets that bar.

## Updating plan.md

When work is completed:

- change the relevant item status to `Completed`;
- record the completion date;
- summarize the delivered behavior;
- record verification performed;
- add important follow-up work or known limitations;
- update `Last updated`;
- do not mark incomplete or unverified work as completed.

When work is partially completed:

- keep the item as `In Progress`;
- record what is complete;
- record what remains and why;
- do not hide blockers or failed verification.

When the user's request changes project direction:

- update the appropriate plan section;
- preserve useful historical entries under `Completed`;
- do not silently delete prior decisions;
- clearly mark superseded decisions.

## Verification

A green check is evidence only if it was capable of turning red. These three rules exist because
each one caught a real defect that every passing test had missed.

### 1. Every invariant needs a test that deliberately breaks it

Testing that something works does not test the invariant; testing that it *keeps* working while
something fails does. Kill the camera, corrupt the model, fill the disk, pull the network — then
assert that the blast radius stayed inside its boundary.

A test that cannot fail is worse than no test, because it reports safety it never checked. Before
trusting one, make it fail on purpose once and watch it report the failure.

> Found this way: a dying camera terminated the whole ingest process, taking every other camera
> with it. It had been that way since the feature was written. Every existing test passed, because
> no test had ever killed a camera mid-stream.

### 2. Verify on the real device against real hardware

`go build`, `go vet`, `go test`, and a clean compile prove the code is well-formed, not that it
behaves. Anything touching cameras, GPU, TensorRT, or the network is verified on the device or it
is not verified.

Exercise the real bytes across real boundaries. A hand-written JSON fixture proves the parser
works on what you imagined; the encoder's actual output proves the two sides agree.

> Found this way: `source_id` carried `omitempty`, so camera 0 — the first camera — was silently
> dropped from every control message. Unit tests passed because they asserted on the struct, not
> on the wire bytes.

### 3. Never tick a checklist item without evidence you can point to

State what was run, on what, and what the numbers were. "Implemented" is not "verified", and
"tests pass" is not evidence when the tests never exercised the claim.

Re-audit ticked items before closing a phase. Cross-check what the checklist says against what
was actually executed, and treat any item you cannot produce evidence for as unticked.

> Found this way: "support different models and batch composition" was ticked while every test
> had used a single camera per branch. Multi-camera batching had never run once, and failed
> immediately the first time it did.

## Scope and Safety

- Do not create unrelated plan items merely to document incidental edits.
- Do not rewrite the complete plan for a small change.
- Preserve user-authored plan content unless it directly conflicts with an explicit new decision.
- Never place credentials, tokens, passwords, or sensitive URLs in `plan.md`.
- A documentation-only task still requires updating `plan.md` when it changes project direction or working rules.

