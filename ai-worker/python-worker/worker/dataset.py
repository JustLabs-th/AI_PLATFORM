"""Dataset download and YOLO format preparation.

Fetches dataset export from media-service (internal auth),
downloads images via presigned URLs, and creates YOLO directory structure.
"""

import json
import logging
import os
import random
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import requests
import yaml

from worker.utils import ensure_dir

log = logging.getLogger("dataset")


# Share of a dataset's images that may fail to download before training is
# refused (rounded down, so tiny datasets tolerate no failure).
MAX_DOWNLOAD_FAILURE_RATIO = 0.05


def download_dataset(cfg, dataset_id: str, run_id: str, negative_ratio: float = 0.0) -> str:
    """Download dataset and prepare YOLO format.

    negative_ratio: max fraction of negative samples (images without annotations)
                    relative to positives. Default 0.0 = labeled only. Set to 0.10 for 10% background.

    Returns path to data.yaml.
    """
    base = Path(cfg.work_dir) / f"train_{run_id}" / "dataset"
    ensure_dir(str(base))

    # 1. Fetch export metadata from media-service
    export_data = _fetch_export(cfg, dataset_id)

    labels = export_data["labels"]
    images = export_data["images"]
    annotations = export_data["annotations"]

    if not images:
        raise RuntimeError("dataset has no images — upload at least 1 image before training")

    # 2. Build label index: labelId -> class index
    label_index = {}
    class_names = []
    for lbl in labels:
        label_index[lbl["id"]] = lbl["index"]
        class_names.append(lbl["name"])

    if not class_names:
        raise RuntimeError("dataset has no labels defined — add at least one label class before training")

    # 3. Group annotations by image ID
    ann_by_image: dict[str, list[dict[str, Any]]] = {}
    for ann in annotations:
        img_id = ann["imageId"]
        ann_by_image.setdefault(img_id, []).append(ann)

    # 4. Separate positives (annotated) from negatives (unannotated background)
    shuffled = list(images)
    random.seed(42)
    random.shuffle(shuffled)

    positives = [img for img in shuffled if ann_by_image.get(img["id"])]
    negatives = [img for img in shuffled if not ann_by_image.get(img["id"])]

    if not positives:
        raise RuntimeError(
            f"dataset has {len(images)} image(s) but none have annotations — "
            "draw bounding boxes on at least 2 images before training"
        )

    if len(positives) < 2:
        raise RuntimeError(
            f"dataset has only {len(positives)} annotated image — "
            "need at least 2 annotated images to create a train/val split"
        )

    # Cap negatives to avoid model miscalibration (configurable via negative_ratio)
    max_neg = max(0, int(len(positives) * negative_ratio))
    if len(negatives) > max_neg:
        log.info("dataset_neg_capped total=%d capped=%d", len(negatives), max_neg)
        negatives = negatives[:max_neg]

    combined = positives + negatives
    # Re-shuffle so negatives don't clump at the tail and end up entirely in val
    random.shuffle(combined)

    # 5. Split 80/20 train/val — always guarantee at least 1 image in val
    n = len(combined)
    n_val = max(1, int(n * 0.2))
    n_train = n - n_val  # rest goes to train

    splits = {
        "train": combined[:n_train],
        "val": combined[n_train:],
    }

    # Create directories (train + val only — no test split needed for YOLO)
    for split in ["train", "val"]:
        ensure_dir(str(base / "images" / split))
        ensure_dir(str(base / "labels" / split))

    # 6. Download images and write YOLO label files
    failed_downloads = 0
    for split, split_images in splits.items():
        for img in split_images:
            img_id = img["id"]
            storage_key = img["storageKey"]
            width = img["width"]
            height = img["height"]

            # Determine extension from storage key
            ext = os.path.splitext(storage_key)[1] or ".jpg"
            img_filename = f"{img_id}{ext}"
            label_filename = f"{img_id}.txt"

            img_path = base / "images" / split / img_filename
            label_path = base / "labels" / split / label_filename

            # Download image via presigned URL
            download_url = img.get("downloadUrl", "")
            try:
                _download_image(cfg, download_url, str(img_path))
            except Exception as e:
                log.warning("image_download_failed", extra={
                    "imageId": img_id,
                    "storageKey": storage_key,
                    "error": str(e),
                })
                failed_downloads += 1
                continue

            # Write YOLO label file
            img_annotations = ann_by_image.get(img_id, [])
            lines = []
            for ann in img_annotations:
                label_id = ann["labelId"]
                if label_id not in label_index:
                    continue

                class_idx = label_index[label_id]
                geometry = ann["geometry"]
                if isinstance(geometry, str):
                    geometry = json.loads(geometry)

                yolo_line = _geometry_to_yolo(geometry, ann["annotationType"], class_idx, width, height)
                if yolo_line:
                    lines.append(yolo_line)

            with open(label_path, "w") as f:
                f.write("\n".join(lines))
                if lines:
                    f.write("\n")

    # Training on whatever happened to download would report success on a
    # different dataset than the user labelled. Tolerate a few misses only.
    if failed_downloads > max(0, int(n * MAX_DOWNLOAD_FAILURE_RATIO)):
        raise RuntimeError(
            f"{failed_downloads} of {n} dataset images failed to download — "
            "check object storage access and try again"
        )

    # 7. Post-download validation — ensure val has at least 1 actual file
    val_images_dir = base / "images" / "val"
    val_image_files = list(val_images_dir.glob("*")) if val_images_dir.exists() else []
    if not val_image_files:
        raise RuntimeError(
            "validation split is empty after download — "
            "check that images have valid download URLs and try again"
        )

    # 8. Write data.yaml (train + val only)
    data_yaml_path = base / "data.yaml"
    data_config = {
        "path": str(base),
        "train": "images/train",
        "val": "images/val",
        "nc": len(class_names),
        "names": class_names,
    }
    with open(data_yaml_path, "w") as f:
        yaml.dump(data_config, f, default_flow_style=False)

    train_count = len(list((base / "images" / "train").glob("*")))
    val_count = len(val_image_files)
    log.info("dataset_prepared", extra={
        "datasetId": dataset_id,
        "totalImages": len(images),
        "annotatedImages": len(positives),
        "trainImages": train_count,
        "valImages": val_count,
        "classes": len(class_names),
        "dataYaml": str(data_yaml_path),
    })

    return str(data_yaml_path)


def validate_dataset_split(data_yaml_path: str) -> dict[str, int]:
    """Count images and annotation instances per split.

    Reads label .txt files to count actual instances written to disk.
    Raises RuntimeError if either split has 0 instances so training never
    starts with a silent bad dataset.
    """
    with open(data_yaml_path) as f:
        data_cfg = yaml.safe_load(f)

    base = Path(data_cfg["path"])
    stats: dict[str, int] = {}

    for split in ("train", "val"):
        img_dir = base / "images" / split
        label_dir = base / "labels" / split

        n_images = len(list(img_dir.glob("*"))) if img_dir.exists() else 0

        n_instances = 0
        if label_dir.exists():
            for lf in label_dir.glob("*.txt"):
                with open(lf) as f:
                    n_instances += sum(1 for line in f if line.strip())

        stats[f"{split}_images"] = n_images
        stats[f"{split}_instances"] = n_instances

    log.info(
        "dataset_split_summary total=%d+%d  instances=%d+%d",
        stats["train_images"], stats["val_images"],
        stats["train_instances"], stats["val_instances"],
        extra=stats,
    )

    if stats["train_instances"] == 0:
        raise RuntimeError(
            f"train split has {stats['train_images']} image(s) but 0 labelled instances — "
            "check that annotations exported correctly and image dimensions are stored in the DB"
        )
    if stats["val_instances"] == 0:
        raise RuntimeError(
            f"val split has {stats['val_images']} image(s) but 0 labelled instances — "
            "add more annotated images so validation always has at least 1 instance, "
            "or check that image width/height are stored in the DB"
        )

    return stats

def download_verify_dataset(cfg, dataset_id: str, run_id: str) -> str:
    """Download dataset and prepare IMAGE-LEVEL classification format for verification.

    Derive class by labels:
      - if an image has any annotation with labelName == 'verify_invalid' -> invalid
      - else if has any annotation with labelName == 'verify_ok' -> ok
      - else -> skip

    Returns path to dataset root:
      <work_dir>/verify_<run_id>/dataset
        train/ok, train/invalid
        val/ok, val/invalid
    """
    base = Path(cfg.work_dir) / f"verify_{run_id}" / "dataset"
    ensure_dir(str(base))

    export_data = _fetch_export(cfg, dataset_id)
    labels = export_data.get("labels") or []
    label_id_to_name = {str(l.get("id")): str(l.get("name") or "") for l in labels}
    images = export_data.get("images") or []
    annotations = export_data.get("annotations") or []

    if not images:
        raise RuntimeError("dataset has no images")

    # Group annotations by image ID
    ann_by_image: dict[str, list[dict[str, Any]]] = {}
    for ann in annotations:
        img_id = ann.get("imageId")
        if not img_id:
            continue
        ann_by_image.setdefault(str(img_id), []).append(ann)

    # Decide class per image by labelName rules
    def image_class(img_id: str) -> str | None:
        anns = ann_by_image.get(img_id, [])
        has_invalid = False
        has_ok = False
        for a in anns:
            name = str(a.get("labelName") or "").strip().lower()
            if not name:
                lid = str(a.get("labelId") or "")
                name = label_id_to_name.get(lid, "").strip().lower()
            if name == "verify_invalid":
                has_invalid = True
            elif name == "verify_ok":
                has_ok = True
        if has_invalid:
            return "invalid"
        if has_ok:
            return "ok"
        return None

    eligible = []
    for img in images:
        img_id = str(img.get("id") or "")
        if not img_id:
            continue
        cls = image_class(img_id)
        if cls in {"ok", "invalid"}:
            eligible.append((img, cls))

    if not eligible:
        raise RuntimeError("verify dataset has no eligible images (need labels verify_ok/verify_invalid)")

    # Deterministic shuffle/split (80/20)
    random.seed(42)
    random.shuffle(eligible)
    n = len(eligible)
    n_train = max(1, int(n * 0.8))
    train_items = eligible[:n_train]
    val_items = eligible[n_train:]

    # Create dirs
    for split in ["train", "val"]:
        for cls in ["ok", "invalid"]:
            ensure_dir(str(base / split / cls))

    def download_one(img: dict[str, Any], split: str, cls: str) -> bool:
        img_id = str(img.get("id") or "")
        storage_key = str(img.get("storageKey") or "")
        download_url = str(img.get("downloadUrl") or "")
        if not img_id or not storage_key:
            return False

        ext = os.path.splitext(storage_key)[1] or ".jpg"
        img_filename = f"{img_id}{ext}"
        out_path = base / split / cls / img_filename

        try:
            _download_image(cfg, download_url, str(out_path))
            return True
        except Exception as e:
            log.warning("verify_image_download_failed", extra={
                "imageId": img_id,
                "storageKey": storage_key,
                "error": str(e),
            })
            return False

    # Download
    counts = {"train_ok": 0, "train_invalid": 0, "val_ok": 0, "val_invalid": 0}
    for img, cls in train_items:
        if download_one(img, "train", cls):
            counts[f"train_{cls}"] += 1
    for img, cls in val_items:
        if download_one(img, "val", cls):
            counts[f"val_{cls}"] += 1

    # Must have at least 1 image in each split overall; class imbalance is allowed but warn
    if (counts["train_ok"] + counts["train_invalid"]) == 0:
        raise RuntimeError("verify dataset download resulted in empty train split")
    if (counts["val_ok"] + counts["val_invalid"]) == 0:
        log.warning("verify_dataset_val_empty", extra={"datasetId": dataset_id, "runId": run_id})

    log.info("verify_dataset_prepared", extra={
        "datasetId": dataset_id,
        "runId": run_id,
        "root": str(base),
        "counts": counts,
    })

    return str(base)


def _tls_verify(cfg) -> bool | str:
    return getattr(cfg, "tls_ca_bundle", "") or bool(getattr(cfg, "tls_verify", True))


def _download_image(cfg, url: str, dest: str) -> None:
    """Download image from presigned URL to local path."""
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise RuntimeError("image download URL must use http(s)")
    limit = int(getattr(cfg, "max_download_bytes", 100 * 1024 * 1024))
    tmp = f"{dest}.partial"
    try:
        with requests.get(url, stream=True, verify=_tls_verify(cfg), timeout=(10, 60)) as resp:
            resp.raise_for_status()
            declared = int(resp.headers.get("Content-Length", "0") or 0)
            if declared > limit:
                raise RuntimeError(f"image exceeds MAX_DOWNLOAD_BYTES ({limit})")
            written = 0
            with open(tmp, "wb") as f:
                for chunk in resp.iter_content(chunk_size=65536):
                    if not chunk:
                        continue
                    written += len(chunk)
                    if written > limit:
                        raise RuntimeError(f"image exceeds MAX_DOWNLOAD_BYTES ({limit})")
                    f.write(chunk)
        os.replace(tmp, dest)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def _fetch_export(cfg, dataset_id: str) -> dict[str, Any]:
    """Fetch dataset export from ai-service internal API."""
    # Use server_base_url (monolith) with service token auth.
    # Falls back to legacy media_service_url if set separately.
    base = getattr(cfg, "media_service_url", None) or cfg.server_base_url
    url = f"{base}/internal/datasets/{dataset_id}/export"
    token = getattr(cfg, "internal_secret", None) or cfg.service_token
    headers = {
        "X-Internal-Service": "python-worker",
        "X-Internal-Secret": token,
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    }

    resp = requests.get(url, headers=headers, verify=_tls_verify(cfg), timeout=(10, 30))
    if resp.status_code != 200:
        raise RuntimeError(f"dataset export failed: {resp.status_code} {resp.text[:500]}")

    body = resp.json()
    if not body.get("success"):
        raise RuntimeError(f"dataset export error: {body}")

    return body["data"]


def _geometry_to_yolo(
    geometry: dict[str, Any],
    annotation_type: str,
    class_idx: int,
    img_width: int,
    img_height: int,
) -> str | None:
    """Convert annotation geometry to YOLO format line.

    YOLO format: class_id center_x center_y width height (all normalized 0-1)
    """
    if annotation_type == "bounding_box":
        # geometry: {"x": px, "y": py, "width": pw, "height": ph} — pixel coords
        if img_width <= 0 or img_height <= 0:
            return None
        x = float(geometry.get("x", 0))
        y = float(geometry.get("y", 0))
        w = float(geometry.get("width", 0))
        h = float(geometry.get("height", 0))

        if w <= 0 or h <= 0:
            return None

        cx = (x + w / 2) / img_width
        cy = (y + h / 2) / img_height
        nw = w / img_width
        nh = h / img_height

        cx = max(0.0, min(1.0, cx))
        cy = max(0.0, min(1.0, cy))
        nw = max(0.0, min(1.0, nw))
        nh = max(0.0, min(1.0, nh))

        return f"{class_idx} {cx:.6f} {cy:.6f} {nw:.6f} {nh:.6f}"

    elif annotation_type == "bounding_box_normalized":
        # geometry: {"x": cx, "y": cy, "w": w, "h": h} — all normalized, YOLO center convention
        cx = float(geometry.get("x", 0))
        cy = float(geometry.get("y", 0))
        w  = float(geometry.get("w", 0))
        h  = float(geometry.get("h", 0))

        if w <= 0 or h <= 0:
            return None

        cx = max(0.0, min(1.0, cx))
        cy = max(0.0, min(1.0, cy))
        w  = max(0.0, min(1.0, w))
        h  = max(0.0, min(1.0, h))

        return f"{class_idx} {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}"

    elif annotation_type == "polygon_normalized":
        # geometry: {"points": [{"x": 0-1, "y": 0-1}, ...]} — normalized pixel coords
        points = geometry.get("points", [])
        if len(points) < 3:
            return None

        xs = [float(p.get("x", 0)) for p in points]
        ys = [float(p.get("y", 0)) for p in points]

        x_min, x_max = min(xs), max(xs)
        y_min, y_max = min(ys), max(ys)

        w = x_max - x_min
        h = y_max - y_min
        if w <= 0 or h <= 0:
            return None

        cx = x_min + w / 2
        cy = y_min + h / 2

        cx = max(0.0, min(1.0, cx))
        cy = max(0.0, min(1.0, cy))
        w  = max(0.0, min(1.0, w))
        h  = max(0.0, min(1.0, h))

        return f"{class_idx} {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}"

    elif annotation_type == "polygon":
        # geometry: {"points": [{"x": px, "y": py}, ...]} — pixel coords
        if img_width <= 0 or img_height <= 0:
            return None
        points = geometry.get("points", [])
        if len(points) < 3:
            return None

        xs = [float(p.get("x", 0)) for p in points]
        ys = [float(p.get("y", 0)) for p in points]

        x_min, x_max = min(xs), max(xs)
        y_min, y_max = min(ys), max(ys)

        w = x_max - x_min
        h = y_max - y_min
        if w <= 0 or h <= 0:
            return None

        cx = (x_min + w / 2) / img_width
        cy = (y_min + h / 2) / img_height
        nw = w / img_width
        nh = h / img_height

        cx = max(0.0, min(1.0, cx))
        cy = max(0.0, min(1.0, cy))
        nw = max(0.0, min(1.0, nw))
        nh = max(0.0, min(1.0, nh))

        return f"{class_idx} {cx:.6f} {cy:.6f} {nw:.6f} {nh:.6f}"

    # point annotations are not useful for detection training
    return None
