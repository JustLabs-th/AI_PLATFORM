# ADR 003: Outbound pull model for workers and Edges

- Status: Accepted
- Date: 2026-07-30

## Context

GPU workers and factory Edge devices commonly sit behind firewalls/NAT and should not expose
control ports.

## Decision

Workers and Edges initiate registration, heartbeat, long-poll, result, and Event requests to AI
Service. AI Service owns desired state; devices reconcile it. Durable deliveries use idempotency and
retry/backoff.

## Consequences

Interactive operations are asynchronous. UI receives a request/session ID and polls or streams
status. Long-poll timeouts, cancellation, stale work recovery, and capability negotiation are
required.
