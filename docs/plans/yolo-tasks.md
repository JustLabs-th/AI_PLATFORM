# Plan: annotation and training for every YOLO26 task

- Status: Planned (2026-10-02). Only Detection is supported end to end today.
- Source: Ultralytics task docs (https://docs.ultralytics.com/tasks, read 2026-10-02).
- Workspace tracking: `plan.md`, item "2026-10-02 (YOLO tasks beyond detection)".

## What Ultralytics YOLO26 supports

| Task | Model | Output | Dataset format (YOLO) |
|---|---|---|---|
| Detection | `yolo26n.pt` … `x` | boxes + class | `.txt` per image: `class cx cy w h` (normalized) |
| Instance segmentation | `yolo26n-seg.pt` | box + mask per object | `.txt`: `class x1 y1 x2 y2 … xn yn` (normalized polygon) |
| Semantic segmentation | `yolo26n-sem.pt` | class per pixel: `result.semantic_mask.data` (H×W) | single-channel PNG mask, pixel = class id, 255 = ignore; or YOLO polygon `.txt`, rasterized at train time |
| Classification | `yolo26n-cls.pt` | class for the whole image (top-k) | folders `train/<class>/*.jpg`, `val/<class>/*.jpg` |
| Pose | `yolo26n-pose.pt` | box + keypoints | `.txt`: `class cx cy w h px1 py1 v1 …`; yaml `kpt_shape: [K, 3]`, `flip_idx` |
| OBB | `yolo26n-obb.pt` | rotated box + class | `.txt`: `class x1 y1 x2 y2 x3 y3 x4 y4` (normalized corners) |
| Depth estimation | `yolo26n-depth.pt` | metres per pixel: `result.depth.data` (H×W float32) | RGB in `images/`, ground-truth depth in `depth/` (uint16 PNG in mm, or NPY in m); yaml `depth_scale`, `max_depth` |

The docs report ONNX and TensorRT export for these tasks (confirmed on the semantic and depth
pages; the others are long-standing). There is no true 3D (cuboids, point clouds) in Ultralytics.
Depth is monocular, so its "2.5D" output is not a 3D model.

## Where the platform is today

| Layer | Detect | Others |
|---|---|---|
| Annotation UI (frontend-v2) | bbox draw/resize | none: `useImageAnnotations.ts` round-trips bbox only |
| Storage (ai-service `annotations`) | `bbox` | `polygon` column exists, but nothing writes it from the UI |
| Dataset export → worker (`dataset.py`) | `bounding_box` → YOLO | `polygon` is collapsed to a bbox (still a detect label) |
| Training (ai-worker) | `train_detect`, YOLO26 n–x | none; `job_runner` knows only `train_detect` |
| Checkpoints in the worker image | `yolo26n.pt` only | none (the worker is offline; every checkpoint must be bundled) |
| Model metadata | `task_type`, `class_names` | `keypoint_count` is read for imported pose models |
| Edge runtime (DeepStream) | primary detect | secondary pose (imported `.pt` only); no seg/sem/cls/obb/depth parser |
| Workflow metadata contract | `models[k].objects` | `models[k].people` (pose) |

So every task beyond Detection touches all five layers: the annotation tool, the storage
contract, export, training, and the Edge parser plus metadata contract.

## Two paths per task: use pretrained, or train (user, 2026-10-02)

When an official YOLO26 pretrained model already does the job, use it as-is: no annotation and no
training. Training is only for custom classes or custom keypoints. The two paths share the Edge
work, so **Edge support for a task comes first**, and annotation/training only where needed.

| Task | Official pretrained (dataset) | Usable as-is in a factory? | Needs our training when |
|---|---|---|---|
| Detect | COCO, 80 classes | yes for person, vehicle, forklift-like "truck" | parts, defects, OCR characters (already trained) |
| Instance seg | COCO, 80 classes | yes for person/vehicle outlines (safety zones) | part outlines, spills |
| Pose | COCO person, 17 keypoints | **yes**: safety and ergonomics, already used via import | non-human keypoints (part corners) |
| Classification | ImageNet, 1000 classes | rarely (generic classes) | OK/NG, variant, defect type |
| OBB | DOTA (aerial) | no (aerial classes) | rotated parts or pallets |
| Semantic seg | Cityscapes, ADE20K | partly: ADE20K indoor classes (floor, wall, person) | surface or compound regions |
| Depth | general scenes, metric output | **yes**, without any sensor at runtime (validate accuracy first) | domain fine-tuning needs ground-truth depth |

### Pretrained path (Phase P)

1. **Model library entries per task.** Register the official `yolo26{n,s}-{task}.pt` in the shared
   pretrained library (`create-pretrained-model`). Each entry carries `task_type`, classes or
   keypoint names, and the license note. A project adopts one with the existing
   `use-pretrained-model`, so no new route is needed.
2. **The Edge runs the task:** the same parser and metadata work as in each phase below. That
   phase's Edge part moves ahead of its annotation and training parts.
3. **Class filter in the Model node.** Pretrained models carry generic classes (80 COCO), so the
   node selects which classes to emit (e.g. only `person`). That keeps the payload and the logic
   small.
4. **Engine build.** The Edge already builds TensorRT engines from `.pt`; extend it per task.

### Effect on the order

- **Pose:** works today with the imported pretrained model. Adding it to the library is enough.
  Pose *training* drops to last.
- **Depth:** no longer blocked. Pretrained depth runs without a sensor; a sensor is needed only
  to *validate* accuracy, or to fine-tune.
- **Instance seg** and **detect** (COCO classes) are usable as-is for person/vehicle safety
  cases; train only for parts.
- **Classification, OBB, semantic seg** mostly need our own labels, so they keep the
  annotate → train path.

## Shared foundation (Phase 0)

Done once, before the first new task.

1. **Typed annotations.**
   - An annotation gets `shape`: `bbox | polygon | rotated_box | keypoints | mask | image_label`.
   - `geometry` is a JSON column per shape, with a migration that keeps `bbox`/`polygon` readable.
   - The backend validates geometry per shape: point count, normalized range, a closed polygon,
     and the keypoint count matching the label set.
2. **Dataset task.**
   - A dataset declares its `task` (`detect` default for existing datasets).
   - The task fixes which shapes the editor offers and which export is built.
   - A dataset can be re-targeted only by an explicit conversion (e.g. polygon → bbox for detect).
     Shapes are never mixed silently.
3. **Export per task** in `dataset.py`: write the exact Ultralytics layout in the table above, and
   test each with a real Ultralytics dataset check (`check_det_dataset` / `check_cls_dataset`). The
   check runs on the generated files, not on a hand-written fixture (rule.md).
4. **Generic training job.**
   - `train_<task>` (`train_detect` keeps its name).
   - It selects `yolo26{size}-{suffix}.pt` and reports task metrics:
     - detect/seg/pose/obb: mAP;
     - cls: top-1/top-5;
     - sem: mIoU and pixel accuracy;
     - depth: δ1, abs_rel, RMSE.
5. **Checkpoints.** Bundle every task's base checkpoint in the worker image, at least the `n`
   size per task, then `s`. Heartbeat discovery reports which are present. The backend refuses a
   train job whose checkpoint the chosen worker lacks, instead of failing on the worker.
6. **Model metadata per task.**
   - `task_type` plus the task contract: `class_names`, `kpt_shape` and keypoint names, the ignore
     index (sem), `depth_scale`/`max_depth` (depth).
   - `validateModelOutputMetadata` checks it at deploy, as it does for detect today.
7. **Verification job** (`train_verify`) per task. It exports to ONNX/TensorRT-ready form, and the
   Edge engine builder accepts the task.

## Phase plan

Ordered by value and by how much already exists.

### Phase 1 — Instance segmentation (`-seg`)

- **Annotate:**
  - polygon tool (click points, close, edit vertices);
  - "polygon from box" via auto-label with an existing seg model.
  - The DB `polygon` column already exists.
- **Train:** `train_segment`; export `class x1 y1 … xn yn`.
- **Edge:**
  - a seg output parser (boxes plus mask prototypes);
  - masks never go into NDJSON per frame;
  - emit per object `{bbox, area_px, contour (simplified to ≤ 32 points, normalized)}`.
- **Metadata contract:** `models[k].objects[i].mask = {area, contour}`, plus LogicContext, prompt,
  contract checks and the dry run.
- **Why first:** storage is half there, the polygon export exists, and seg masks feed Image Measure
  (exact part outline instead of a box).

### Phase 2 — OBB (`-obb`)

- **Annotate:** a rotated-box tool (draw a box, rotate with a handle).
- **Train:** `train_obb`; export the 4 normalized corners.
- **Edge:** an OBB parser; objects gain `angle_deg` and `corners[4]`.
- **Use:** parts lying at an angle (tyres, pallets, labels), where a level box over-covers.

### Phase 3 — Pose (`-pose`) training

- **Annotate:**
  - a keypoint template per dataset: names, `kpt_shape`, skeleton edges, `flip_idx`;
  - click each keypoint inside its box; visibility per point (0/1/2).
- **Train:** `train_pose`; export the box plus keypoints and the yaml `kpt_shape`/`flip_idx`.
- **Edge:** runs pose as a secondary model and, since 2026-11-17, as the primary model. (Was: allow a primary pose model, or keep secondary
  only and document it.)
- **Note:** this replaces the "import a `.pt` trained elsewhere" path for pose.

### Phase 4 — Classification (`-cls`)

- **Annotate:** one label per image (image list with a class picker; keyboard shortcuts for speed).
- **Train:** `train_classify`; export the folder layout.
- **Edge:** a classifier on the full frame, or as a secondary on crops of a primary detect model
  (DeepStream secondary classifier, `process-mode=2`). Output `models[k].top = [{class, confidence}]`.
- **Use:** OK/NG of a whole part image, reading a variant, defect type of a detected region.

### Phase 5 — Semantic segmentation (`-sem`)

- **Annotate:**
  - a mask brush and fill, plus polygons rasterized to the mask;
  - a class palette with an "ignore" class (255).
- **Train:** `train_semantic`; export single-channel PNG masks (or polygons, which Ultralytics
  rasterizes).
- **Edge:**
  - the mask is too big for NDJSON;
  - emit per class `{pixel_fraction}` and, per ROI or zone, the fraction of each class;
  - optionally a downsampled class map for the AI preview overlay only.
- **Use:**
  - coverage and area (rubber/chemical spill, surface condition);
  - fabric or compound region checks.

### Phase 6 — Depth estimation (`-depth`)

- **Pretrained first (Phase P):**
  - run the official depth model on the Edge with no training;
  - emit depth statistics per ROI or per detected object (median, min, max in m);
  - validate against tape-measured distances before any pass/fail use.
- **Fine-tuning only if accuracy is not enough.** It needs ground-truth depth per image (a depth
  camera, stereo or LiDAR at capture time), so the "annotation" is importing paired depth maps
  (PNG mm or NPY m). `train_depth` fine-tunes per the docs (AdamW, `lr0≈1e-4`).

### Not in scope

- True 3D annotation (cuboids, point clouds, multi-view): Ultralytics has no such task.
- Video object tracking as a training task. Tracking stays in DeepStream (nvtracker); video is
  sampled to frames for annotation (exists today).

## Cross-cutting rules

- Each task is additive and versioned:
  - a capability per task on the Worker heartbeat (checkpoint present) and the Edge heartbeat
    (parser present);
  - the backend gates train jobs and deployments on them (docs/compatibility.md rule 4).
- Per-frame NDJSON stays small (≤ 256 KiB line limit today). Masks and depth maps are summarized
  on the Edge, never shipped raw.
- Every new label shape gets backend validation tests, a real export→Ultralytics dataset check, a
  training smoke test on a tiny dataset on the GPU worker, and an Edge parser self-test. Each test
  is shown to fail once against a broken implementation (rule.md).
- The Logic Generator learns each task's metadata shape (LogicContext, prompt, contract, dry run),
  as was done for `measurements`.

## Open decisions for the user

1. The order. Proposed:
   1. Phase P for pose (library entry only) and depth (Edge parser);
   2. instance seg (Edge, then annotation/training for parts);
   3. OBB;
   4. classification;
   5. semantic seg;
   6. pose training.
2. Checkpoint sizes to bundle per task (image size grows with each).
3. Whether a dataset may hold several tasks (one image set, labels per task) or one task each. The
   plan proposes one task per dataset plus explicit conversion.
