# Architectural Decisions

The original accepted ADRs remain in [`../adr/`](../adr/) to preserve their paths and history:

1. [Four independently deployable systems](../adr/001-four-deployable-systems.md)
2. [Gateway and authentication boundaries](../adr/002-gateway-and-auth-boundaries.md)
3. [Outbound pull model for Workers and Edges](../adr/003-outbound-pull-execution.md)
4. [S3-compatible artifact storage](../adr/004-object-storage.md)
5. [Separate camera preview from dataset capture](../adr/005-camera-capture-and-preview.md)

New decision records are stored in this directory. Do not duplicate an existing decision merely to
renumber it. Amend or supersede a record explicitly when the architecture changes.

- [ADR 006: Central admin-owned Edge Registry](006-central-admin-edge-registry.md)
- [ADR 007: Native single-owner camera ingest](007-native-single-owner-camera-ingest.md)
- [ADR 008: Workflow secret bindings](008-workflow-secret-bindings.md)
- [ADR 009: Image Measure node](009-image-measure-node.md)
- [ADR 011: OIDC single sign-on through Keycloak](011-oidc-sso-keycloak.md)
- [ADR 012: One Cameras node, expanded to Camera nodes at publish](012-cameras-node.md)
