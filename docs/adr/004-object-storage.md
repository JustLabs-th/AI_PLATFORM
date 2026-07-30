# ADR 004: S3-compatible artifact storage

- Status: Accepted
- Date: 2026-07-30

## Context

Images, models, videos, and temporary captures are unsuitable for PostgreSQL and must be available
to browsers and compute components without sharing storage credentials.

## Decision

AI Service coordinates S3-compatible storage. Internal operations use `S3_ENDPOINT`; browser access
uses short-lived URLs based on `S3_PUBLIC_URL`. Credentials remain server-side.

## Consequences

The public endpoint must be browser-reachable and TLS-compatible. Buckets default private; any
public-read exception must be explicitly reviewed. Presign failures are operational errors and must
be logged safely with object/session identifiers, never credentials.
