# Cross-service Compatibility Policy

## Version types

- **Platform version:** coordinated release recorded in `platform-version.yaml` and tagged
  `platform-vMAJOR.MINOR.PATCH`.
- **Component version:** independently built frontend, AI Service, worker, and Edge Agent version.
- **Contract version:** wire-format compatibility boundary such as `edge_api`, `worker_api`,
  `runtime_api`, and `event_envelope`.
- **Capability:** optional behavior reported by a component, such as `live_preview_v1`.

## Compatibility rules

1. AI Service is deployed before a worker/Edge/frontend that calls a new endpoint.
2. Additive optional JSON fields are backward compatible. Receivers must tolerate documented
   optional fields; strict immutable contracts such as `EventEnvelope v1` require coordinated
   changes or a new version.
3. Removing/renaming a field, changing meaning, authentication, or status behavior is a breaking
   contract change and increments the contract major version.
4. Backend must not assign work requiring a capability absent from the worker/Edge heartbeat.
5. Frontend must show an unsupported-version error rather than retrying indefinitely.
6. During rolling deployment, AI Service supports the previous and current component minor release.
7. Database migrations are forward-only and must allow the old service version during the stated
   rollback window, or the release notes must explicitly declare no binary rollback.

## Minimum compatibility matrix

The authoritative values live in `platform-version.yaml`.

| Consumer | Provider | Required contract |
|---|---|---|
| Frontend | AI Service | `browser_api` |
| AI Worker | AI Service | `worker_api` |
| Edge Agent | AI Service | `edge_api` |
| Workflow runtime | Edge Agent | `runtime_api` |
| Edge Agent | AI Service Events | `event_envelope` |

## Capability negotiation

Heartbeat should report component version, runtime API version, architecture, and optional
capabilities. New work is gated server-side. Absence means unsupported; version-string comparison
alone must not be used to infer optional behavior.

Registered features:

| Feature | Reported by | Gates |
|---|---|---|
| `workflow_secret_bindings_v1` | Edge Agent ≥ 1.9.32 | deployments whose version references `${KEY}` secret bindings (ADR 008) |
| `image_measure_v1` | Edge Agent ≥ 1.9.35 with `SINGLE_INGEST_V2` and a native runtime whose `--features` lists it | deployments whose version has an Image Measure node (ADR 009) |

Example:

```json
{
  "app_version": "1.1.0",
  "capabilities": {
    "runtime_api_version": "1",
    "features": ["snapshot_capture", "dataset_capture", "live_preview_v1"]
  }
}
```

## Release checklist

- Update `platform-version.yaml`.
- Document added/removed endpoints and capabilities.
- Prove previous/current rolling compatibility.
- Run contract, authorization, build, migration, and security CI.
- Record migration recovery and component rollback order.
- Tag only the exact commit whose checks passed.
