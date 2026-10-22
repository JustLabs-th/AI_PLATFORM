# Image Measure plan

The Image Measure node's own plan: which operations it gains and in what order. The design rules
are in ADR 009 (`docs/decisions/009-image-measure-node.md`). The workspace `plan.md` only tracks
the current Image Measure work item and points here.

- Status: Planned (nothing implemented beyond `line_distance`)
- Date: 2026-10-02

## Context

ADR 009 shipped the Image Measure node with one operation, `line_distance`, written in plain C++17
so the Jetson build needs no new dependency. The node is meant to grow into a general set of fixed
inspection operations (ADR 009 §5). The user decided the order on 2026-10-02:

- **Phase 1:** every operation plain C++ can do well (simple maths on pixels in an ROI).
- **Phase 2:** link OpenCV from JetPack, and add the operations that need it (contours, Hough,
  template matching, code readers, calibration).

## Rules every operation follows (unchanged from ADR 009)

- It is a fixed, parameterized operation. The node never runs user- or LLM-written code.
- It runs on the CPU, inside the ROI only. It has `every_n_frames` and a time budget
  (`reason: "budget"`), and never blocks or crashes the camera pipeline.
- It runs on the GigE host frame with the event's exact PTS (`reason: "no_frame"` otherwise).
  RTSP stays `unsupported_source` until the RTSP work (ADR 009 phase 6).
- It returns `found=false` with a `reason` and null numbers whenever it cannot measure. It never
  emits a guess.
- Pass/fail stays in Workflow logic. The operation only measures.
- Coordinates are normalized 0–1. Lengths are reported in px, and in mm when a scale is set.
- Each operation has a native self-test on synthetic frames (exact expected value, every
  `found=false` case, time per call), and every invariant is shown to fail once against a broken
  implementation (rule.md).

## Shared work before the first new operation (Phase 1.0)

1. **Common result envelope.** Every result is `{op, found, reason?, elapsed_ms, ...op fields}`.
   ai-service, the dry run, the contract checker and the prompt get the field list per `op`, not one
   global list (`measurementFields` becomes a map keyed by op).
2. **Operation dispatch (native).** `BranchMeasure` carries the op name and a params variant.
   `parse_branch_measures` validates per op, `measure_on_host_frame` dispatches, and
   `add_measurements_json` writes per-op fields. One header per op under `src/measure/`, each with
   its own self-test, all run by `--self-test-measure`.
3. **The reference model becomes optional per op.** Operations that use model boxes need it.
   For the others it only chooses which frame events carry the result (frame events exist only
   while the primary model detects something), so it defaults to the primary model.
4. **Shared scale.** The scale methods (`reference_height_mm`, `mm_per_px`, `camera`, `none`) move
   into one helper used by every op. `reference_height_mm` is available only to ops that have
   reference boxes.
5. **Capabilities per op.** The runtime's `--features` lists one feature per op
   (`image_measure_v1` = `line_distance`; new ops add `image_measure_<op>_v1`). ai-service gates
   deploys on the ops a version uses, the same way it gates `image_measure_v1` today.
6. **Editor.** `MeasureConfig` switches its form on `operation`. The ROI editor, camera and scale
   controls are shared. Some ops take a line or point tool instead of a polygon (a short "gauge
   line" across the gap).
7. **Overlay (optional).** Draw the found line, edge, circle or box in the AI preview, so the
   operator can see what was measured. Uses the existing `preview_overlay` channel.

## Phase 1 — plain C++ (no new dependency)

In suggested order. Each is about the size of `line_distance` or smaller.

### 1.1 `edge_position`: where a part's edge is

- **Use:** a part, strip or bead edge position along a gauge line, e.g. tread or ply alignment.
- **Config:**
  - a gauge line (two normalized points) or an ROI plus scan direction;
  - polarity (`dark_to_light`, `light_to_dark`, `any`);
  - min contrast;
  - which edge (`first`, `last`, `strongest`);
  - band width (pixels averaged across the line).
- **Maths:**
  - average the profile across the band;
  - take the 1D gradient;
  - find the peak that matches the polarity;
  - refine to sub-pixel with a parabola;
  - for an ROI, run per strip and fit a line with the same robust fit as `line_distance`.
- **Output:** `edge_x, edge_y, position_px` (along the gauge), `contrast`, `angle_deg` (ROI mode),
  `confidence`.
- **found=false:** `no_edge` (contrast below the minimum), `ambiguous` (two edges within 10% of
  each other's strength when `strongest` is set), `too_few_strips`.

### 1.2 `gap_width`: distance between two edges on one profile

- **Use:** the gap between parts, slit width, overlap, strip width, thickness seen from the side.
- **Config:** as `edge_position`, plus the pair rule (`outer` = first and last edge, `inner` =
  the gap between two parts) and the expected range in px (to reject noise).
- **Maths:**
  - two edge searches on the same profile with opposite polarity;
  - width = the distance between them;
  - with an ROI, per strip, reporting the median and min/max over the strips.
- **Output:** `width_px, width_mm, width_min_mm, width_max_mm, edge1_*, edge2_*, strips_used`.
- **found=false:** `no_edge`, `out_of_range`, `too_few_strips`.

### 1.3 `line_to_line`: distance and angle between two lines

- **Use:** two painted lines, the line-to-line spacing on a tyre, parallelism.
- **Config:** two ROIs, or one ROI plus `line_count: 2`, with the same colour rules as
  `line_distance`.
- **Maths:**
  - reuse `find_line` once per ROI (or keep the two best peaks per strip);
  - distance = from the midpoint of line A to line B, perpendicular;
  - angle = the difference of the two angles.
- **Output:** `distance_px, distance_mm, angle_between_deg, line1_*, line2_*`.
- **found=false:** as `line_distance`, for either line.

### 1.4 `colour_check`: is the colour in the ROI right

- **Use:** a colour stripe or mark on the part, compound colour, presence of a coloured label.
- **Config:**
  - the target colour (HSV range, or a Lab reference plus a ΔE tolerance);
  - the ROI, or "inside the reference model's boxes" (per box);
  - the minimum fraction of matching pixels.
- **Maths:**
  - convert to HSV or Lab with the same integer conversion as OpenCV (documented constants);
  - count the pixels in range;
  - mean and median Lab;
  - ΔE76 (ΔE2000 optional).
- **Output:** `match_fraction, mean_hsv, mean_lab, delta_e`, and per box when boxes are used.
- **found=false:** `roi_empty`, `overexposed` (too many saturated pixels to judge colour).
- **Note:** a colour cast changes the result, so `image_quality` (1.6) should run alongside it.

### 1.5 `angle`: tilt of a line or of an edge

- **Use:** a part sitting crooked, label rotation.
- **Maths:** a by-product of `edge_position` or `line_distance`. Report the angle against image
  horizontal and vertical, or against a reference line from another Measure node.
- Ship it as an output field of 1.1 and 1.3 rather than as a separate op, unless a use needs it
  alone.

### 1.6 `image_quality`: can this frame be trusted

- **Use:** reject blurry, dark, overexposed or blocked frames before trusting OCR or other
  measurements, and alarm on a dirty lens or failing light.
- **Config:** the ROI and limits (optional). The op reports numbers; logic decides.
- **Maths:**
  - sharpness = variance of the Laplacian (3×3 integer kernel);
  - mean and std brightness;
  - percentage of clipped highlight and shadow pixels;
  - contrast (p95 − p5).
- **Output:** `sharpness, brightness_mean, brightness_std, clipped_high_pct, clipped_low_pct,
  contrast`.
- **found=false:** only `roi_empty`. This op is meant to always return numbers.

## Phase 2 — OpenCV 4.8 from JetPack (core, imgproc, objdetect, calib3d)

### 2.0 Link OpenCV

- `find_package(OpenCV 4 COMPONENTS core imgproc objdetect calib3d)`. It is soft-guarded
  (`HAVE_OPENCV`) like `HAVE_MVS`, so machines without it still build. The Phase 2 ops then
  answer `unsupported_build`, and `--features` does not list them.
- JetPack's OpenCV is CPU-only (no CUDA modules). That matches the CPU-only rule.
- The portable self-test container needs `libopencv-dev` (available on Debian over HTTPS).
- Phase 1 ops stay plain C++. They do not switch to OpenCV.
- Amend ADR 009's "no OpenCV" decision for these ops only.

### 2.1 `blob`: count and size of regions

- **Use:**
  - count parts or holes;
  - area of a spot or defect;
  - the width, length and angle of a part from `minAreaRect`.
- **Config:** threshold mode (fixed, Otsu, or colour range from 1.4), morphology (open/close
  size), min/max area, keep-largest-N.
- **Output:** `count`, and per blob `{area_px, area_mm2, cx, cy, width, height, angle_deg}` (capped
  at N).
- **found=false:** `no_blob`; `too_many` (over the cap, to bound cost and payload size).

### 2.2 `circle`: centre and radius

- **Use:** hole position and diameter, bead or ring concentricity.
- **Config:** radius range, method (`hough` or `contour_fit`), expected count.
- **Output:** per circle `{cx, cy, radius_px, radius_mm, roundness}`; `concentricity_px` when two
  are found.
- **found=false:** `no_circle`, `count_mismatch`.

### 2.3 `template_match`: where a known pattern is

- **Use:** logo or emblem position, mould marker, a check that the right part is present.
- **Config:**
  - the template image (an uploaded asset referenced by id, served to the Edge like model
    artifacts and checksummed);
  - the search ROI;
  - the minimum score;
  - an angle range (later; plain `matchTemplate` does not rotate).
- **Output:** `score, x, y, dx_px, dy_px` (offset from the expected position).
- **found=false:** `low_score`.
- **New contract:** a template asset in the Workflow definition. It needs the ai-service
  storage path and Edge download, the same as models.

### 2.4 `code_read`: QR, 1D barcode, ArUco

- **Use:** read a QR or barcode on the part or carrier, and ArUco markers for position.
- **Config:** symbology list, the ROI, max codes.
- **Output:** per code `{type, text, corners[4], angle_deg}`. The text is metadata like OCR.
- **found=false:** `no_code`, `decode_failed` (found but unreadable, which logic can count as
  NG).
- **Note:** decoding can be slow on large ROIs. The budget and `every_n_frames` matter here.

### 2.5 Scale method `calibration`

- **Use:** true mm across the whole frame, including with lens distortion or a tilted camera.
  It replaces `reference_height_mm` where accuracy matters.
- **How:**
  - a one-time calibration from a checkerboard or ChArUco board shown to the camera;
  - the Edge computes the intrinsics plus the plane homography and stores them per camera;
  - every op then maps px to mm through them.
- **New contract:**
  - a calibration record per camera (on the Edge, mirrored to ai-service for display);
  - an editor flow: capture N frames, compute, show the reprojection error.
- **found=false:** `not_calibrated` when this method is selected and no calibration exists.

### 2.6 Later, if a use appears

- Feature-based alignment (ORB/AKAZE), for parts that rotate or scale, where `template_match`
  fails.
- Optical flow (conveyor speed) and background subtraction (foreign objects). These keep state
  across frames, so they need a different execution model than the per-frame ops above.

## Not planned

- `dnn` (running ONNX on the CPU). Inference belongs to DeepStream/TensorRT.
- `ml` (SVM, k-NN). Model training belongs to the AI Worker.
- Arbitrary OpenCV pipelines or user code (ADR 009).

## Consequences

- Each op is an additive contract: native params, payload fields, ai-service validation and
  prompt, frontend form, dry-run shape, and a capability. A Workflow using an op deploys only to
  Edges that report it.
- Phase 2 adds a build dependency to the native runtime and an install requirement (JetPack's
  OpenCV, `libopencv` 4.8) that the Edge installer must check.
- `template_match` and `calibration` add new stored artifacts. They are the largest items and
  should come last unless a line needs them first.
- Every op needs device validation against physical measurements before it is used for pass/fail.
