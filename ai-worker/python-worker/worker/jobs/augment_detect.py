"""Augmentation job for detection datasets.

Downloads a labeled dataset from media-service, applies Albumentations
transforms to each labeled image N times, and uploads the augmented
images + annotations back to the same dataset via media-service internal APIs.
"""

import io
import json
import logging
import os
from pathlib import Path
from typing import Any, Callable, Optional

import albumentations as A
import requests
from PIL import Image

from worker.config import load_config
from worker.dataset import _fetch_export, _tls_verify

log = logging.getLogger("augment_detect")

# Default transforms used when payload does not specify any
DEFAULT_TRANSFORMS = [
    {"name": "HorizontalFlip",           "p": 0.5},
    {"name": "RandomBrightnessContrast", "p": 0.5},
    {"name": "HueSaturationValue",       "p": 0.3},
    {"name": "Rotate",                   "limit": 15, "p": 0.5},
    {"name": "GaussNoise",               "p": 0.3},
    {"name": "RandomScale",              "scale_limit": 0.2, "p": 0.5},
    {"name": "Perspective",              "p": 0.3},
]


def _build_transform(transform_defs: list[dict]) -> A.Compose:
    """Build an Albumentations Compose pipeline from a list of transform dicts.

    Each dict must have a 'name' key matching an Albumentations class name.
    All other keys are passed as keyword arguments to the class constructor.
    """
    transforms = []
    for td in transform_defs:
        td = dict(td)  # copy so we can pop 'name'
        name = td.pop("name")
        cls = getattr(A, name, None)
        if cls is None:
            log.warning("augment_unknown_transform name=%s — skipping", name)
            continue
        transforms.append(cls(**td))

    return A.Compose(
        transforms,
        bbox_params=A.BboxParams(
            format="pascal_voc",
            label_fields=["label_ids"],
            min_visibility=0.3,
        ),
    )


def _download_bytes(cfg, url: str) -> bytes:
    """Download image bytes from a presigned URL."""
    try:
        resp = requests.get(url, verify=_tls_verify(cfg), timeout=60)
        resp.raise_for_status()
        return resp.content
    except requests.RequestException:
        raise RuntimeError("image download failed; check TLS trust and object access") from None


def _upload_image(
    cfg,
    dataset_id: str,
    image_bytes: bytes,
    filename: str,
    content_type: str,
) -> str:
    """POST image to /internal/datasets/:datasetId/images/upload.

    Returns the new imageId (UUID string).
    """
    url = f"{cfg.media_service_url}/internal/datasets/{dataset_id}/images/upload"
    headers = {
        "X-Internal-Service": "python-worker",
        "X-Internal-Secret": cfg.internal_secret,
    }
    files = {"file": (filename, io.BytesIO(image_bytes), content_type)}
    data = {"source_type": "augmented"}

    resp = requests.post(url, headers=headers, files=files, data=data, verify=_tls_verify(cfg), timeout=60)
    if resp.status_code not in (200, 201):
        raise RuntimeError(
            f"image upload failed: {resp.status_code} {resp.text[:300]}"
        )

    body = resp.json()
    # Response: {"success": true, "data": {"imageId": "..."}}
    image_id = (body.get("data") or {}).get("imageId")
    if not image_id:
        raise RuntimeError(f"upload response missing imageId: {body}")
    return str(image_id)


def _create_annotations(cfg, image_id: str, annotations: list[dict]) -> None:
    """POST /internal/images/:imageId/annotations/batch."""
    url = f"{cfg.media_service_url}/internal/images/{image_id}/annotations/batch"
    headers = {
        "X-Internal-Service": "python-worker",
        "X-Internal-Secret": cfg.internal_secret,
        "Content-Type": "application/json",
    }
    body = {"annotations": annotations}
    resp = requests.post(url, headers=headers, json=body, verify=_tls_verify(cfg), timeout=30)
    if resp.status_code not in (200, 201):
        raise RuntimeError(
            f"annotation batch failed: {resp.status_code} {resp.text[:300]}"
        )


def augment_detect_job(
    payload: dict[str, Any],
    report: Callable[[int, str, Optional[dict[str, Any]]], None],
    stop_event,
) -> dict[str, Any]:
    """Augmentation job: download dataset, apply Albumentations, upload variants.

    Payload fields:
      - datasetId     (required) UUID of the target dataset
      - countPerImage (int, default 20) augmented variants per labeled image
      - transforms    (list[str], optional) list of Albumentations class names
                      e.g. ["HorizontalFlip", "Rotate", "GaussNoise"]
                      If absent or empty, all DEFAULT_TRANSFORMS are used.
    """
    cfg = load_config()

    dataset_id: str = payload.get("datasetId") or ""
    if not dataset_id:
        raise RuntimeError("datasetId is required in payload")

    count_per_image: int = max(1, int(payload.get("countPerImage") or 20))

    # Resolve which transforms to apply
    requested_names: list[str] = payload.get("transforms") or []
    if requested_names:
        # Filter DEFAULT_TRANSFORMS to only the requested names (preserves params)
        name_set = set(requested_names)
        transform_defs = [t for t in DEFAULT_TRANSFORMS if t["name"] in name_set]
        if not transform_defs:
            log.warning(
                "augment_detect: none of the requested transforms matched defaults %s — using all defaults",
                requested_names,
            )
            transform_defs = DEFAULT_TRANSFORMS
    else:
        transform_defs = DEFAULT_TRANSFORMS

    report(0, "estimating dataset size")

    # Fetch dataset metadata (no image file downloads yet)
    export_data = _fetch_export(cfg, dataset_id)

    labels: list[dict] = export_data.get("labels") or []
    images: list[dict] = export_data.get("images") or []
    annotations: list[dict] = export_data.get("annotations") or []

    if not images:
        raise RuntimeError("dataset has no images")

    # Build annotation index: imageId -> list of annotation dicts
    ann_by_image: dict[str, list[dict]] = {}
    for ann in annotations:
        img_id = ann.get("imageId")
        if img_id:
            ann_by_image.setdefault(str(img_id), []).append(ann)

    # Label index: labelId -> label dict (for passthrough in augmented annotations)
    label_by_id = {str(lbl["id"]): lbl for lbl in labels}

    # Only process images that have bounding_box annotations
    labeled_images = [
        img for img in images
        if ann_by_image.get(str(img["id"]))
        and any(
            a.get("annotationType") == "bounding_box"
            for a in ann_by_image[str(img["id"])]
        )
    ]

    total_new = len(labeled_images) * count_per_image
    log.info(
        "augment_detect_estimate labeled=%d countPerImage=%d total_new=%d",
        len(labeled_images),
        count_per_image,
        total_new,
    )
    report(0, f"estimating: {len(labeled_images)} labeled images × {count_per_image} = {total_new} new images")

    if not labeled_images:
        log.warning("augment_detect: no labeled images with bounding_box annotations found")
        return {"uploaded": 0, "skipped": 0}

    # Build Albumentations pipeline from resolved transform defs
    transform = _build_transform(transform_defs)

    uploaded = 0
    skipped = 0

    for img_idx, img in enumerate(labeled_images):
        if stop_event.is_set():
            log.info("augment_detect: stop_event set — aborting after %d images", img_idx)
            break

        img_id = str(img["id"])
        download_url = img.get("downloadUrl", "")
        img_width = int(img.get("width") or 0)
        img_height = int(img.get("height") or 0)
        storage_key = img.get("storageKey", "")

        if not download_url:
            log.warning("augment_detect: image %s has no downloadUrl — skipping", img_id)
            skipped += 1
            continue

        # Determine extension from storage key for the augmented filename
        ext = os.path.splitext(storage_key)[1] or ".jpg"
        content_type = "image/jpeg" if ext.lower() in (".jpg", ".jpeg") else "image/png"

        # Gather bounding_box annotations for this image
        raw_anns = [
            a for a in ann_by_image.get(img_id, [])
            if a.get("annotationType") == "bounding_box"
        ]
        if not raw_anns:
            skipped += 1
            continue

        # Download original image bytes
        try:
            img_bytes = _download_bytes(cfg, download_url)
        except Exception as e:
            log.warning("augment_detect: download failed imageId=%s error=%s", img_id, e)
            skipped += 1
            continue

        # Load into numpy array for Albumentations
        try:
            pil_img = Image.open(io.BytesIO(img_bytes)).convert("RGB")
            import numpy as np
            img_array = np.array(pil_img)
            h, w = img_array.shape[:2]
            if img_width <= 0:
                img_width = w
            if img_height <= 0:
                img_height = h
        except Exception as e:
            log.warning("augment_detect: PIL open failed imageId=%s error=%s", img_id, e)
            skipped += 1
            continue

        # Convert annotations to pascal_voc bboxes for Albumentations
        # geometry: {"x": px_x, "y": px_y, "width": px_w, "height": px_h}
        bboxes = []
        label_ids_for_bboxes = []
        ann_label_map = []  # parallel list to raw_anns — only bounding_box ones

        for ann in raw_anns:
            geom = ann.get("geometry") or {}
            if isinstance(geom, str):
                try:
                    geom = json.loads(geom)
                except Exception:
                    continue

            x = float(geom.get("x", 0))
            y = float(geom.get("y", 0))
            bw = float(geom.get("width", 0))
            bh = float(geom.get("height", 0))

            if bw <= 0 or bh <= 0:
                continue

            x_min = max(0.0, x)
            y_min = max(0.0, y)
            x_max = min(float(img_width), x + bw)
            y_max = min(float(img_height), y + bh)

            if x_max <= x_min or y_max <= y_min:
                continue

            bboxes.append([x_min, y_min, x_max, y_max])
            label_ids_for_bboxes.append(str(ann.get("labelId", "")))
            ann_label_map.append(ann)

        if not bboxes:
            skipped += 1
            continue

        # Apply transform count_per_image times
        for variant_idx in range(count_per_image):
            if stop_event.is_set():
                break

            try:
                result = transform(
                    image=img_array,
                    bboxes=bboxes,
                    label_ids=label_ids_for_bboxes,
                )
            except Exception as e:
                log.warning(
                    "augment_detect: transform failed imageId=%s variant=%d error=%s",
                    img_id, variant_idx, e,
                )
                skipped += 1
                continue

            aug_bboxes = result["bboxes"]
            aug_label_ids = result["label_ids"]

            if not aug_bboxes:
                # All boxes were clipped out by min_visibility — skip this variant
                skipped += 1
                continue

            # Encode augmented image as bytes
            try:
                aug_pil = Image.fromarray(result["image"])
                buf = io.BytesIO()
                fmt = "PNG" if content_type == "image/png" else "JPEG"
                aug_pil.save(buf, format=fmt, quality=92)
                aug_bytes = buf.getvalue()
            except Exception as e:
                log.warning(
                    "augment_detect: encode failed imageId=%s variant=%d error=%s",
                    img_id, variant_idx, e,
                )
                skipped += 1
                continue

            aug_filename = f"aug_{img_id}_{variant_idx}{ext}"

            # Upload augmented image
            try:
                new_image_id = _upload_image(cfg, dataset_id, aug_bytes, aug_filename, content_type)
            except Exception as e:
                log.warning(
                    "augment_detect: upload failed imageId=%s variant=%d error=%s",
                    img_id, variant_idx, e,
                )
                skipped += 1
                continue

            # Build annotation batch for the augmented image
            # Convert pascal_voc (x_min, y_min, x_max, y_max) back to {x, y, width, height}
            aug_h, aug_w = result["image"].shape[:2]
            annotation_batch = []
            for (x_min, y_min, x_max, y_max), label_id in zip(aug_bboxes, aug_label_ids):
                geom_dict = {
                    "x": float(x_min),
                    "y": float(y_min),
                    "width": float(x_max - x_min),
                    "height": float(y_max - y_min),
                }
                annotation_batch.append({
                    "labelId": label_id,
                    "annotationType": "bounding_box",
                    "geometry": json.dumps(geom_dict),
                })

            if annotation_batch:
                try:
                    _create_annotations(cfg, new_image_id, annotation_batch)
                except Exception as e:
                    log.warning(
                        "augment_detect: annotation batch failed imageId=%s newImageId=%s error=%s",
                        img_id, new_image_id, e,
                    )

            uploaded += 1

        # Progress: base 1% through labeled images (1–99 range)
        progress = max(1, int(((img_idx + 1) / len(labeled_images)) * 99))
        report(
            progress,
            f"image {img_idx + 1}/{len(labeled_images)} — uploaded {uploaded} variants",
        )

    report(100, f"completed — uploaded {uploaded}, skipped {skipped}")
    log.info("augment_detect_done uploaded=%d skipped=%d", uploaded, skipped)

    return {"uploaded": uploaded, "skipped": skipped}
