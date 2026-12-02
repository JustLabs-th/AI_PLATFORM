# ADR 012: One Cameras node, expanded to Camera nodes at publish

Status: Accepted, 2026-12-02. Batches 1 and 2 deployed; batch 3 (conversion of existing workflows, Measure, logic generator) built; see `plan.md`.

A workflow belongs to one Edge (workspace invariant 4), and the Edge has a known set of cameras.
Authoring one Camera node per camera (Curing-Unit 3 and 7 each have eight, with their own settings
and zones) repeats work and lets the node list drift from the Edge. Authors get one **Cameras** node
instead: shared settings (fps, reconnect, reconnect_delay_sec, transport, latency_ms) and a list of the
Edge's cameras, each switched on or off and carrying its own zones.

Decision: the Cameras node exists in the **draft only**. When a definition is validated or published,
`expandCameraGroups` (ai-service, `handler/http/workflow_cameras.go`) replaces it, in the same place
in the node list, by one `camera` node per enabled camera and a `tool_binding` edge to `main` for each.
A published version, the Edge manifest compiler (`compileDeepStreamManifest`), the Python tools and
Measure nodes therefore see exactly the definition they see today. No edge-agent release and no
database migration are needed, and published versions stay immutable.

Rules:
- Each camera has a `node_key` ("camera-N", the name logic and Measure nodes use). It is given the first
  time the camera is enabled (smallest free N, also persisted at save) and never changes, so a camera
  switched off and on keeps its name and its number is never reused.
- A switched-off camera is left out of the published definition; its zones stay in the draft.
- The expansion is deterministic (node id `<group id>:<node_key>`), so an unchanged draft publishes the
  same bytes and the version hash deduplicates.
- Problems found while expanding (no enabled camera, missing or duplicate camera_key, duplicate or invalid
  node_key, two Cameras nodes) are errors on the Cameras node, and the definition is not published.
- Converting an existing workflow (editor button, one undoable step) keeps each camera's name, camera and zones, takes the most common value of
  each setting when the old nodes disagreed (and says so), and refuses when it cannot keep the runtime identical: no Edge, a direct RTSP camera,
  a camera on another Edge, the same camera twice. Nothing is saved or published by it.
- Measure nodes choose among the switched-on cameras by `node_key` (the backend already validates against the expanded definition), and the logic
  generator reads the saved draft expanded, so it sees the same cameras and zones.
- Changing the workflow's Edge empties the node's camera list (the cameras belonged to the old Edge); the
  shared settings stay.

Rejected: a multi-camera node in the runtime contract (schema change, edge-agent and Python tools release
to every Edge, two contracts to support); and only a button that creates N nodes (no change to the model,
the duplication stays).

Rollout: (1) backend contract and expansion, not visible; (2) the node, the camera table and the zone modal
in the editor; (3) a per-workflow conversion of existing Camera nodes (keeping `camera-N`, zone names and
polygons) and every place that reads Camera nodes from a draft (Measure ROI, the logic generator context,
pre-deploy checks).
