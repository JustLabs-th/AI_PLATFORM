"""Predict job: run YOLO inference on dataset images and create bounding box annotations."""

import json
import logging
import os
import tempfile
import threading
from typing import Any, Callable, Optional

import requests

from worker.config import load_config
from worker.dataset import _fetch_export, _download_image, _tls_verify

log = logging.getLogger("predict_job")


def _scope_images(images: list[dict[str, Any]], image_ids: Any) -> list[dict[str, Any]]:
    """Keep only the requested images; no list (or an empty one) keeps every image."""
    if not image_ids:
        return images
    wanted = {str(i) for i in image_ids}
    scoped = [img for img in images if str(img.get("id")) in wanted]
    if not scoped:
        raise RuntimeError("none of the requested images were found in the dataset")
    return scoped


def predict_job(
    payload: dict[str, Any],
    report: Callable[[int, str, Optional[dict[str, Any]]], None],
    stop_event,
) -> dict[str, Any]:
    """Run YOLO inference on dataset images and post annotations to media-service."""
    from ultralytics import YOLO

    cfg = load_config()

    dataset_id = payload.get("datasetId")
    if not dataset_id:
        raise RuntimeError("datasetId is required in payload")

    model_download_url = payload.get("modelDownloadUrl")
    if not model_download_url:
        raise RuntimeError("modelDownloadUrl is required in payload")

    job_id = payload.get("jobId") or ""
    confidence = float(payload.get("confidence") or 0.5)
    # Defaults to False (don't touch the dataset's real annotations) unless
    # ai-service forwarded an explicit true — the "Auto-Label Dataset"
    # callers (DatasetsTab.tsx/LabelingTab.tsx) set this; the Model Testing
    # tab does not, so a "Test" click never writes to the dataset.
    save_annotations = bool(payload.get("saveAnnotations", False))

    report(5, "Downloading model weights")

    with tempfile.TemporaryDirectory() as tmpdir:
        model_path = os.path.join(tmpdir, "model.pt")
        _download_file(cfg, model_download_url, model_path)

        report(10, "Loading model")
        model = YOLO(model_path)

        report(15, "Fetching dataset metadata")
        export_data = _fetch_export(cfg, dataset_id)
        labels = export_data.get("labels") or []
        images = export_data.get("images") or []

        if not images:
            raise RuntimeError("dataset has no images")

        # Filter to single image if imageId specified
        image_id_filter = payload.get("imageId")
        if image_id_filter:
            images = [img for img in images if img["id"] == image_id_filter]
            if not images:
                raise RuntimeError(f"image {image_id_filter} not found in dataset")

        # Scope to a list of images (pre-annotating images just imported from Event evidence) so images
        # that already carry annotations are not predicted on again. Absent/empty = the whole dataset.
        images = _scope_images(images, payload.get("imageIds"))

        # Build class_name → label_id map (lowercase for case-insensitive match)
        name_to_label_id: dict[str, str] = {}
        label_id_to_name: dict[str, str] = {}
        for lbl in labels:
            name_to_label_id[lbl["name"].strip().lower()] = lbl["id"]
            label_id_to_name[lbl["id"]] = lbl["name"]

        total = len(images)
        processed = 0
        annotated = 0
        save_failures = 0
        last_save_error = ""
        # Collected instead of persisted when save_annotations is False — the
        # test-only path; see the resultAnnotation shape ai-service's
        # listJobAnnotations expects (model_handler.go).
        test_annotations: list[dict[str, Any]] = []

        for img_meta in images:
            if stop_event.is_set():
                break

            img_id = img_meta["id"]
            storage_key = img_meta["storageKey"]
            ext = os.path.splitext(storage_key)[1] or ".jpg"
            img_path = os.path.join(tmpdir, f"{img_id}{ext}")

            try:
                _download_image(cfg, img_meta.get("downloadUrl", ""), img_path)
            except Exception as e:
                log.warning("predict_image_download_failed", extra={"imageId": img_id, "error": str(e)})
                processed += 1
                _report_progress(report, processed, total)
                continue

            try:
                try:
                    results = model(img_path, conf=confidence, verbose=False, end2end=False)
                except TypeError:
                    results = model(img_path, conf=confidence, verbose=False)
            except Exception as e:
                log.warning("predict_inference_failed", extra={"imageId": img_id, "error": str(e)})
                processed += 1
                _report_progress(report, processed, total)
                _rm(img_path)
                continue

            annotations = []
            if results and results[0].boxes is not None:
                boxes = results[0].boxes
                # BBox is stored normalized (0-1) relative to image size — use the
                # actual decoded image shape, not DB width/height (often 0/stale).
                orig_h, orig_w = results[0].orig_shape
                n_boxes = len(boxes)
                if n_boxes > 0:
                    confs = [float(boxes.conf[i].cpu().numpy()) for i in range(n_boxes)]
                    cls_names = [model.names[int(boxes.cls[i].cpu().numpy())] for i in range(n_boxes)]
                    log.info("predict_detections", extra={
                        "imageId": img_id,
                        "numDetections": n_boxes,
                        "classes": cls_names,
                        "confidences": [round(c, 3) for c in confs],
                        "threshold": confidence,
                        "projectLabels": list(name_to_label_id.keys()),
                    })
                for i in range(n_boxes):
                    xyxy = boxes.xyxy[i].cpu().numpy()
                    cls = int(boxes.cls[i].cpu().numpy())
                    cls_name = model.names[cls].strip().lower()

                    label_id = name_to_label_id.get(cls_name)
                    if not label_id:
                        log.debug("predict_label_skip", extra={"imageId": img_id, "cls": cls_name, "knownLabels": list(name_to_label_id.keys())})
                        continue  # no matching project label — skip

                    x1, y1, x2, y2 = float(xyxy[0]), float(xyxy[1]), float(xyxy[2]), float(xyxy[3])
                    # Store as YOLO center convention (cx, cy, w, h) normalized — must match
                    # the bounding_box_normalized contract used by all other annotation sources.
                    w_norm = round((x2 - x1) / orig_w, 6)
                    h_norm = round((y2 - y1) / orig_h, 6)
                    geometry = json.dumps({
                        "x": round((x1 + x2) / 2 / orig_w, 6),
                        "y": round((y1 + y2) / 2 / orig_h, 6),
                        "width": w_norm,
                        "height": h_norm,
                    })
                    annotations.append({
                        "labelId": label_id,
                        "annotationType": "bounding_box",
                        "geometry": geometry,
                    })

            if annotations:
                if save_annotations:
                    error = _post_annotations(cfg, img_id, annotations, job_id)
                    if error:
                        save_failures += 1
                        last_save_error = error
                        _rm(img_path)
                        processed += 1
                        _report_progress(report, processed, total)
                        continue
                else:
                    for i, ann in enumerate(annotations):
                        geom = json.loads(ann["geometry"])
                        test_annotations.append({
                            "id": f"test-{img_id}-{i}",
                            "image_id": img_id,
                            "job_id": job_id,
                            "label_id": ann["labelId"],
                            "label_name": label_id_to_name.get(ann["labelId"], ""),
                            "bbox": {
                                "x": geom["x"], "y": geom["y"],
                                "w": geom["width"], "h": geom["height"],
                            },
                        })
                annotated += 1

            _rm(img_path)
            processed += 1
            _report_progress(report, processed, total)

    if save_failures:
        # Some detections were not stored. Report the run as failed so nobody
        # trusts a dataset that is only partly pre-labelled.
        raise RuntimeError(
            f"annotations saved for {annotated}/{total} images; {save_failures} image(s) failed to save "
            f"(last error: {last_save_error})"
        )

    verb = "Pre-labeling" if save_annotations else "Test run"
    report(100, f"{verb} complete: annotated {annotated}/{total} images")
    log.info("predict_job_done", extra={
        "datasetId": dataset_id, "annotated": annotated, "total": total, "saveAnnotations": save_annotations,
    })
    if save_annotations:
        return {"artifacts": []}
    return {"artifacts": [], "annotations": test_annotations}


def _report_progress(report, processed: int, total: int) -> None:
    progress = 15 + int((processed / max(total, 1)) * 80)
    report(min(progress, 95), f"Processed {processed}/{total} images")


def _download_file(cfg, url: str, dest: str) -> None:
    """Download a file from a URL (presigned MinIO) to a local path."""
    try:
        resp = requests.get(url, stream=True, verify=_tls_verify(cfg), timeout=300)
        resp.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in resp.iter_content(chunk_size=65536):
                f.write(chunk)
    except requests.RequestException:
        raise RuntimeError("artifact download failed; check TLS trust and object access") from None



def _post_annotations(cfg, image_id: str, annotations: list[dict], job_id: str = "") -> str:
    """POST batch annotations to media-service internal endpoint.

    Returns "" on success, otherwise a short error description.
    """
    url = f"{cfg.media_service_url}/internal/images/{image_id}/annotations/batch"
    headers = {
        "X-Internal-Service": "python-worker",
        "X-Internal-Secret": cfg.internal_secret,
        "Content-Type": "application/json",
    }
    body: dict = {"annotations": annotations}
    if job_id:
        body["jobId"] = job_id
    try:
        resp = requests.post(url, data=json.dumps(body), headers=headers, verify=_tls_verify(cfg), timeout=30)
        if resp.status_code not in (200, 201):
            log.warning("annotations_post_failed", extra={
                "imageId": image_id,
                "status": resp.status_code,
                "body": resp.text[:200],
            })
            return f"HTTP {resp.status_code}"
    except Exception as e:
        log.warning("annotations_post_error", extra={"imageId": image_id, "error": str(e)})
        return type(e).__name__
    return ""


def _rm(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass
