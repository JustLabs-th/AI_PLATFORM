# Multi-model Edge Workflow plan

## Design rule

- Put models in one Workflow only when they have a dependency, cascade, fusion, or shared state.
- Put independent model jobs in separate Workflows. Single Ingest still shares one camera session
  between those Workflows.

## Target use case

Detect a two-level stacked pallet continuously. Only while that condition is active, run a
full-frame person-pose model and let Workflow Python decide whether a person is manually lifting
or moving the pallet. Pose must not run on a pallet crop because the person's body can extend
outside that box.

```text
pallet-stack detector (continuous)
              |
              +-- stacked pallet found --> activate person pose for a bounded window
                                                |
                                                +--> Python condition --> EventLog + evidence
```

## Execution contract

- One Workflow owns one isolated multi-model branch and may contain 1-4 models.
- Exactly one `primary` detect model runs continuously and owns tracking/zones.
- A `secondary` model declares `trigger_model`, `trigger_classes`, `operate_on`, and an
  `activation_ms` window. The first supported secondary task is `pose` on `full_frame`.
- Frames are decoded once per camera. Models create no additional RTSP sessions or decoders.
- Each model has its own content-addressed TensorRT engine and GIE identity. Updating one artifact
  replaces only the owning Workflow branch; sibling Workflows remain live.
- Python receives stable metadata keyed by model tool key. Returning `None` publishes nothing;
  returning `EventLog` preserves the existing Event/evidence path.
- A one-model Workflow is represented as one implicit primary detect model and remains backward
  compatible.

Example secondary Model-node configuration:

```json
{
  "stage": "secondary",
  "task": "pose",
  "operate_on": "full_frame",
  "trigger_model": "pallet-detector",
  "trigger_classes": ["stacked_pallet"],
  "activation_ms": 5000
}
```

## Phase 0 - Contracts and safety

- [x] Allow 1-4 Model nodes and require exactly one primary model.
- [x] Validate detect-to-pose dependencies and full-frame pose semantics.
- [x] Compile every model into a secret-free manifest and preserve the cascade in desired topology.
- [x] Prepare/cache a TensorRT engine independently for every Model node.
- [x] Include artifact task/output metadata and reject a detect/pose mismatch before deployment.

## Phase 1 - Native multi-inference chain

- [x] Extend the control protocol with ordered model specs and unique GIE IDs.
- [x] Run primary detect + tracker continuously from the existing branch mux.
- [x] Add a secondary full-frame pose path without another decode or RTSP connection.
- [x] Activate/deactivate secondary inference from the primary trigger with hysteresis/windowing.
- [x] Isolate secondary failure so primary inference and sibling Workflows remain live.

## Phase 2 - Pose metadata and Python

- [x] Parse Ultralytics pose tensors into normalized keypoints with confidence. (The native parser
      covers raw and end-to-end YOLO pose layouts; its JetPack 6 self-test passed with the
      production `max_people=10` limit.)
- [x] Correlate primary detections and secondary pose results by camera/frame timestamp. (The Edge
      emits both results under stable `event.models[tool_key]` keys, and the live canary delivered
      pose metadata through the shared single-ingest branch.)
- [x] Expose `event.models[tool_key]` autocomplete/types to Workflow Python.
- [x] Supply a production pallet/manual-move Python example with cooldown and evidence.

## Phase 3 - Product UX and rollout

Status: **Complete for the currently supported Jetson 16 GB target.**

- [x] Configure stage/task/trigger in Model node UI with model compatibility filtering.
- [x] Show per-model engine size, FPS, activation duty cycle, errors, and state in heartbeat.
- [x] Verify deterministic secondary gating. (A canary version with an impossible trigger class
      kept primary detect at 12.4 FPS while pose stayed inactive at 0 FPS/0% duty; restoring the
      real trigger returned both models to about 14 FPS/100% duty.)
- [x] Verify config-only branch replacement and one shared ingest. (Both cameras and the sibling
      production Workflow stayed running, and both model engines were deserialized from cache.)
- [x] Force a secondary-model failure and verify primary inference, shared ingest, and the sibling
      Workflow remain healthy. (`verify_secondary_failure.sh` runs a separate manager against two
      synthetic RTSP cameras: the injected pose failure was isolated while the multi-model primary
      and sibling primary retained FPS, both cameras stayed streaming, and socket count remained
      exactly one session per camera. Fault injection is unavailable unless the standalone process
      is explicitly launched with `AI_EDGE_TEST_FAULTS=1`.)
- [x] Defer Jetson 8 GB certification until that hardware is available. The currently certified
      minimum is Jetson 16 GB; this is an explicit product decision and does not block this phase.

The first live canary is running on the 16 GB Jetson at `192.168.89.220` with a primary detect
model and `yolo26n-pose` secondary model. Both cameras remain on one shared ingest session, both
TensorRT engines were reused on the logic-only v2 deployment, and the new Python guard produces no
pose-event exceptions. Deterministic trigger gating and forced secondary failure isolation were
then verified separately. Jetson 8 GB remains an optional future certification target rather than
an open implementation item.

The live metrics check also exposed and closed a wire-contract defect: native `branch_stats`
reported `cameras` as a count while the Agent expected a list of camera keys, causing the entire
per-model stats record to be discarded. The native runtime now sends the camera-key list, and the
production heartbeat shows model FPS, inferred totals, duty cycle, engine bytes, active state, and
errors. The activated 16 GB canary sample used about 4.0 GB RAM, 24.5% CPU, and 55 C; this is not a
substitute for the still-required 8 GB test.

## Non-goals for the first release

- Arbitrary DAG scheduling between models.
- Cross-camera pose correlation.
- Running pose on every frame while its primary condition is inactive.
- Silently accepting a model whose exported task/output tensor does not match its node contract.
