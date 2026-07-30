# ADR 002: Gateway and authentication boundaries

- Status: Accepted
- Date: 2026-07-30

## Context

Browsers, workers, and Edge devices have different credentials. Exposing internal services or
device secrets to browser code would collapse the trust boundary.

## Decision

Browser traffic reaches AI Service through the HTTPS `/api/ai` gateway and uses user JWTs. Workers
use `SERVICE_TOKEN`; each Edge uses its own bearer token. Authorization is enforced by AI Service,
never by UI visibility. The frontend does not introduce AI-service proxy API routes.

## Consequences

Gateway prefix handling and CORS are release-critical. Edge/worker endpoints authenticate inside
their handlers where JWT middleware is intentionally bypassed. Tokens and RTSP credentials never
appear in browser responses or logs.
