# Prompt: build the Image Measure node (`line_distance` first)

Paste everything below the line into a fresh coding session started in `E:\Projects\AI_PLATFORM`.
Written 2026-10-02 after the design discussion. Re-verify every file reference ("Trace first").

---

## Task

Implement **Phase 1–4** of the "Image Measure node" plan item in `plan.md` (2026-10-02), as
designed in `docs/decisions/009-image-measure-node.md`. Phase 5 (device validation) needs the user
and real tyres. Prepare it, but report it as pending.

The node is a Workflow tool node (`toolType: "measure"`). It runs **in the native runtime** on
frames it already owns and publishes **finished results** to frame metadata:
`event.measurements["<node_key>"]`. The first and only operation in this task is `line_distance`:
the perpendicular distance from a white center line to the center of the objects found by a
selected model node, in mm.

## Read first

1. `CLAUDE.md`, `AGENTS.md`, `rule.md`, `PROJECT_STATUS.md`, and the plan item in `plan.md`.
2. ADR 009, ADR 007 (single native camera owner), ADR 008 (example of a capability-gated feature:
   `workflow_secret_bindings_v1`).
3. `docs/prototypes/center-line/README.md` and `line_distance_proto.py`. This is the reference
   algorithm and its measured accuracy.
4. Subsystem guides: `edge-agent/CLAUDE.md`, `ai-service/CLAUDE.md`, `frontend-v2/CLAUDE.md`.

## Fixed decisions (do not reopen)

- **Fixed operations only:** the node never runs user- or LLM-written OpenCV code.
- **Reference point:** `center` = median of the selected objects' box centres.
- **`center_mode` input:** `row` (default) or `groups`. `groups` splits objects along the line at
  the `group_count − 1` widest gaps (gap = next box's leading edge minus the previous box's
  trailing edge), never at a fixed gap threshold. It emits per-group results in `groups` plus the
  whole-row top-level value.
- **Scale values are inputs with no defaults** (nothing has been measured on the line yet). An
  empty value means `distance_mm: null`, but `distance_px` and `found` still work. Validation must
  allow an empty scale.
- **Reference model:** a selectable model node key, including secondary models in a cascade, with
  an optional class filter. Several Measure nodes per Workflow are allowed.
- **Scale:**
  - `reference_height_mm` (default): `mm_per_px = H_mm / median(box height px)`;
  - also `mm_per_px` (fixed) and `camera` (`Z·p/f`), plus px-only.
  - No camera-distance input is needed for the default.
- **Pass/fail is not the node's job;** Workflow logic decides from `distance_mm`.
- **`found=false`, with null values,** whenever the line or the reference objects are missing,
  fewer than half the strips agree, or the fitted tilt exceeds `max_tilt_deg`. Never emit a wrong
  number.
- **Bounded cost:**
  - CPU OpenCV (core, imgproc), ROI only;
  - `every_n_frames`;
  - a per-frame time budget, beyond which the result is `found=false, reason: "budget"`;
  - the camera pipeline must never block or crash because of a Measure node.
- **Old Edges:** they must not receive Measure nodes. Report heartbeat capability
  `image_measure_v1`, and have ai-service reject deploys of Workflows with a `measure` node to
  Edges without it.

## Algorithm (from the prototype; match it, with tests)

1. **Ridge:** `R(y) = V(y) − (V(y−4) + V(y+4)) / 2` on HSV V. Count only pixels whose saturation
   is below the limit for the "white" colour mode.
2. **Strips:** split the ROI into 16 strips along the line. In each, take the row with the max
   mean `R`, require a relative peak, and refine to sub-pixel with a parabola.
3. **Fit:** least squares `y = k·x + b`, drop strips more than 6 px off, refit.
   `angle = atan(k)`. Reject the fit if fewer than half the strips are kept or `|angle|` exceeds
   the max.
4. **Reference center** `(cx, cy)`: the median box centre of the selected model objects (classes
   filtered), in source pixels.
5. **Distance:** `d_px = (k·cx − cy + b) / √(k² + 1)`, positive when the reference is above the
   line. Then `distance_mm = d_px × mm_per_px`.

## Trace first (report what you find before building)

1. **Frames:** where GigE frames exist as host BGR (`deepstream-runtime/src/runtime/detail/
   camera_types.ipp`, `evidence_snapshot.ipp`), and how to read the frame that matches a model
   result (frame number / PTS correlation). The measurement must use the same frame as the boxes.
2. **Boxes:** where model results per frame are assembled and emitted as frame NDJSON
   (`inference_pose.ipp`, `control_handlers.ipp`, `ingest_manager.cpp`). Add `measurements` there.
3. **Manifest:** how the manifest is compiled from the Workflow definition
   (`edge-agent/deepstream_manifest.go`) and delivered (`single_ingest_topology.go`,
   `ingest_manager.go`). Add `measures[]`.
4. **Python access:** how frame events reach Python (`edge-agent/python_metadata_filter.go`) and
   how `event.get("models")` works. Expose `event.get("measurements")` the same way.
5. **ai-service:** how tool nodes are registered and validated (`toolRegistry`,
   `validateWorkflowGraph` in `internal/handler/http/workflow_handler.go`). Also how
   LogicContext and the prompt describe event fields (`internal/usecase/quicksetup/context.go`,
   `prompt.go`, `contract.go`), and how the dry-run fakes events (`dryrun_harness.py`).
6. **frontend-v2:** how node editors are chosen (`components/projects/workflow/editor/
   NodeSetupTab.tsx`) and how `ZoneEditor` draws polygons on a camera frame.

## Tests (required)

- **Native self-test:** synthetic images with a known line (tilt 0°, 1°, 3°; an extra orange line;
  a glare streak; no line; a colour cast). Assert the position within 0.5 px, the correct
  `found=false` cases, and the time per call.
- **Go:** manifest compilation of `measure` nodes; capability gating; NDJSON round trip of
  `measurements` (real encoder output, not a hand-written fixture; see `rule.md`).
- **Python:** the event exposes `measurements`; `None` when absent.
- **ai-service:** validation (unknown reference model, empty ROI, bad scale), the deploy capability
  gate, the prompt mentions `measurements`, and the dry-run emits them.
- **frontend-v2:** `tsc`, eslint, `npm run build`, `npm test`.
- Every invariant test must be shown to fail once against a deliberately broken implementation
  (`rule.md`).

## Do not

- Commit, push, deploy or install on an Edge without the user asking.
- Open a second camera handle or route frames through Python or the backend.
- Add dependencies beyond OpenCV core/imgproc from JetPack.

## Report

Trace answers, files changed, the contract added, tests and their results, and what still needs
Jetson/device validation (Phase 5). The character height (mm) and the tolerance are entered by
the user later: the height in the node, the tolerance in Workflow logic.
