# Project Working Rules

These rules apply to every change in this repository.

## Required Planning Workflow

1. Read `CLAUDE.md` completely before making architectural or implementation decisions.
2. Read `plan.md` completely before starting work.
3. Identify the active plan item that matches the user's request.
4. Keep the implementation within that item's scope unless the user explicitly changes direction.
5. Follow the clean architecture and Definition of Done in `CLAUDE.md`.
6. After completing and verifying the work, update `plan.md` in the same change.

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

## Scope and Safety

- Do not create unrelated plan items merely to document incidental edits.
- Do not rewrite the complete plan for a small change.
- Preserve user-authored plan content unless it directly conflicts with an explicit new decision.
- Never place credentials, tokens, passwords, or sensitive URLs in `plan.md`.
- A documentation-only task still requires updating `plan.md` when it changes project direction or working rules.

