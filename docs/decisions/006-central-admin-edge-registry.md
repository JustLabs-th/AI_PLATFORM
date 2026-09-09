# ADR 006: Central admin-owned Edge Registry

- Status: Accepted
- Date: 2026-08-28

## Context

Edge hardware identity, credentials, serial numbers, and access state are system inventory. Allowing
individual project users to create or rotate device records weakens access control and makes hardware
ownership ambiguous when an Edge moves between projects.

## Decision

AI Service owns a central Edge Registry. Only system administrators register, assign/unassign,
enable/disable, rotate credentials for, or delete an Edge. An Edge can be assigned to zero or one
project at a time. Project users can inspect the Edge assigned to their project but do not own the
hardware record. Active deployments block reassignment/unassignment.

Migration `ai-service/migrations/033_central_edge_registry.sql` makes `project_id` nullable, changes
project deletion to unassignment, and adds assignment audit fields, Edge model, unique active serial
number, and access status.

## Reason

This preserves device identity across project changes, centralizes credential authority, and keeps
deployment/Event isolation compatible with the existing one-project authorization model.

## Consequences

- Registration is an administrative provisioning step; device self-registration is not restored.
- Project deletion must not delete physical Edge inventory.
- Disabled device tokens are rejected by the service.
- Supporting simultaneous multi-project assignment would require a new authorization/data model and
  is not a transparent schema extension.

## Alternatives considered

- Project-owned Edge records: superseded because lifecycle and credentials outlive a project.
- Many-to-many Edge/project assignment: deferred because current deployments and Events assume one
  project boundary per Edge.
