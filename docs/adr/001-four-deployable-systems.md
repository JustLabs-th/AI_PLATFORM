# ADR 001: Four independently deployable systems

- Status: Accepted
- Date: 2026-07-30

## Context

Browser UI, control-plane data, GPU computation, and on-device execution have different trust,
hardware, scaling, and release requirements.

## Decision

Maintain `frontend`, `ai-service`, `ai-worker`, and `edge-agent` as separate build and deployment
units. They integrate through versioned HTTP contracts. No subsystem imports another subsystem's
internal code.

## Consequences

Each component requires its own runbook, CI build, artifact, version, and compatibility declaration.
Cross-cutting changes deploy provider-first and must preserve rolling compatibility.
