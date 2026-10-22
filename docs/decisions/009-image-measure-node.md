# ADR 009: Image Measure node (native OpenCV measurements)

- Status: Accepted (phases 1–4 implemented 2026-10-02; device validation pending)
- Date: 2026-10-02

## Amendments (2026-10-02, implementation)

Decided with the user while implementing:

- **No OpenCV.** The operation needs only an HSV V/S conversion, row means, a parabola and a
  least-squares fit, so it is plain C++17 (`deepstream-runtime/src/measure/line_distance.hpp`). It
  adds no link dependency to the Jetson build, and its self-test runs on any C++17 compiler
  (`ai-measure-self-test`, and `ai-edge-ingest-manager --self-test-measure` on the device). The
  CPU-only, ROI-only and time-budget rules are unchanged.
- **Reference models: the primary detect model or a secondary pose model.** These are the only
  models whose results reach a frame event. A secondary detect model emits no frame metadata, so a
  measurement on it would never appear; validation rejects it. Supporting it needs a new frame
  event from the secondary detect leg.
- **ROI:** the line is searched in the bounding box of the drawn polygon.
- **Robust start:** the first line estimate is the median of pairwise strip slopes. A plain
  least-squares start was dragged by a glare strip and then rejected the good strips with it (the
  self-test's glare case fails that way).
- **Relative peak:** a strip's peak must be at least 25 (V units) and at least 3× the strip's mean
  ridge response. Without it, the colour-cast case returned a wrong distance instead of
  `found=false`.
- **Same frame:** the measurement uses the GigE host frame whose PTS equals the event's
  `frame_pts_ns` exactly; there is no nearest-frame fallback (`reason: "no_frame"`). RTSP cameras
  report `reason: "unsupported_source"`.
- **Skipped frames:** a node skipped by `every_n_frames` is absent from that event's
  `measurements`; `measurements` itself is present (possibly `{}`) on every frame event of a model
  that has a Measure node, and `event.measurements` is `None` on all other events.
- **Capability:** the Agent reports `image_measure_v1` only under `SINGLE_INGEST_V2` and only when
  `ai-edge-ingest-manager --features` lists it, so an Agent upgraded ahead of its runtime does not
  advertise it.

## Context

The sizemark Workflow on `edge-8gb-tl5` must also check the distance between a white center line
painted on the tyre and the sizemark text. Workflow Python (`main(event)`) receives model metadata
only, never pixels, and must not capture frames or run image processing (AGENTS.md; ADR 007: one
native owner per camera). Training a `center_line` model class gives coarse boxes for a thin
full-width line. The measurement therefore has to run in the native runtime, where frames already
exist (GigE frames are kept as host BGR buffers for exact-frame snapshots).

A prototype on 40 real snapshots (1600×1120, `docs/prototypes/center-line/`) showed:
- line found in 39/40 images, fit residual 0.1–0.3 px;
- a consistent 0.6–1.1° tilt (camera mounting), so distances must be perpendicular to the line;
- the line moves ±20 px between tyres, so it is located on every frame;
- some tyres carry an extra orange line, and colour casts occur, so "white" must mean bright and
  low-saturation relative to the scene;
- one blue-cast image failed, which must surface as `found=false`, never as a wrong value.

## Decision

Add a Workflow tool node, **Image Measure** (`toolType: "measure"`), executed by the native
runtime on the frames it already owns. It offers a **fixed set of operations with parameters**,
never user or LLM-written OpenCV code. The node does its own maths and publishes finished results
in frame metadata.

1. **First operation: `line_distance`.**
   - **Config:**
     - camera node;
     - line search ROI (polygon, normalized);
     - line orientation (horizontal/vertical);
     - line colour (white, or a target colour);
     - max tilt;
     - reference model node key, with an optional class filter (any model node, including
       secondary models in a cascade);
     - reference point: `center` of the selected objects (median of box centres);
     - `center_mode`: `row` (default, one center for all selected objects) or `groups` (split
       the objects along the line into `group_count` groups at the `group_count − 1` widest gaps,
       one center and distance per group; e.g. sizemark `5D1` / `Q7` / `2702` with
       `group_count: 3`);
     - scale method: `reference_height_mm` (default: known physical height of the reference
       objects), `mm_per_px` (fixed calibration) or `camera` (`Z·p/f`), or none (px only).
       Scale values are user inputs with no defaults. When the selected method's value is empty,
       the node still emits `distance_px` and sets `distance_mm` to null, so a Workflow can be
       built and tested before anything is measured on the line.
   - **Maths:**
     - per-strip ridge peak `R(y)=V(y)−(V(y−4)+V(y+4))/2` on low-saturation pixels;
     - sub-pixel parabola;
     - least-squares `y=k·x+b` with 6 px outlier rejection;
     - `d_px=(k·cx−cy+b)/√(k²+1)` (positive = reference above the line);
     - `distance_mm = d_px × mm_per_px`, where `mm_per_px = H_mm / median(box height px)`.
   - **Output** on every frame event:
     `measurements["<node_key>"] = {op, found, distance_mm, distance_px, line_y, line_angle_deg,
     reference_x, reference_y, object_count, confidence}`, coordinates normalized 0–1. In `groups`
     mode, `groups` holds one entry per group, ordered along the line:
     `[{index, distance_mm, distance_px, reference_x, reference_y, object_count}]`. The top-level
     distance is then the whole-row value.
     `found=false` (with nulls) whenever the line or the reference objects are missing, or the fit
     fails its own checks.
2. **Multiple Measure nodes per Workflow** are allowed. Each node pairs one reference model with
   one measurement.
3. **Cost is bounded:**
   - CPU OpenCV (core, imgproc) only, inside the ROI;
   - a per-node `every_n_frames` setting;
   - a hard per-frame time budget, beyond which the result is `found=false` with
     `reason: "budget"`;
   - the measurement never blocks or crashes the camera pipeline.
4. **Pass/fail stays in Workflow logic** (`main(event)` reads `event.measurements`). The node only
   measures.
5. **More operations later on the same frame:** edge position, gap width, line-to-line, colour
   check, blob count/area, template match, circle, angle, QR/barcode, image quality. Each is its own
   tested operation.

## Consequences

- **A contract change across systems:**
  - DeepStream manifest (`measures[]`);
  - native frame-metadata NDJSON (`measurements`);
  - edge-agent manifest compiler and Python event object;
  - ai-service tool registry, validation, LogicContext/prompt and dry-run harness;
  - the frontend-v2 node editor.
  The `measurements` field is additive, and older Edges must not be given Measure nodes. This needs
  a heartbeat capability (`image_measure_v1`), gated like `workflow_secret_bindings_v1`.
- **Hardware testing:** the native runtime must link OpenCV 4.8 (present on JetPack). The
  operation must be verified on the Jetson (`edge-8gb-tl5`, GigE) against physical measurements.
- **RTSP coverage:** RTSP/NVMM cameras need a CPU copy of the ROI. They come after GigE.
- **Accuracy depends on the reference height:** box padding biases the scale. Validate once
  against 5–10 tyres measured with a ruler or vernier, and adjust `H_mm`.
- **Not chosen:** arbitrary OpenCV code (stability, time bounds, sandboxing); a model class for
  the line (pixel accuracy); a fixed line constant (the line moves).
