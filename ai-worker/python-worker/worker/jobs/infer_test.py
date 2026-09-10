"""Infer-test job: single-image YOLO inference for the UI test page."""

import logging
import os
import shutil
import tempfile
import threading
import time
from typing import Any, Callable, Optional

import requests

from worker.config import load_config
from worker.dataset import _tls_verify

log = logging.getLogger("infer_test_job")


def infer_test_job(
    payload: dict[str, Any],
    report: Callable[[int, str, Optional[dict[str, Any]]], None],
    stop_event: threading.Event,
) -> dict[str, Any]:
    """Download a single image + model, run YOLO predict, return detections as resultJson."""
    from ultralytics import YOLO

    cfg = load_config()

    image_url = payload.get("imageDownloadUrl")
    if not image_url:
        raise RuntimeError("imageDownloadUrl is required in payload")

    model_url = payload.get("modelDownloadUrl")
    if not model_url:
        raise RuntimeError("modelDownloadUrl is required in payload")

    confidence = float(payload.get("confidence") or 0.5)

    tmpdir = tempfile.mkdtemp(prefix="infer_test_")
    try:
        # Strip query params before extracting extension (presigned URLs have long query strings)
        model_ext = os.path.splitext(model_url.split("?")[0])[1] or ".pt"
        image_ext = os.path.splitext(image_url.split("?")[0])[1] or ".jpg"

        model_path = os.path.join(tmpdir, f"model{model_ext}")
        image_path = os.path.join(tmpdir, f"image{image_ext}")

        report(10, "Downloading model weights")
        _download_file(cfg, model_url, model_path)

        report(30, "Downloading test image")
        _download_file(cfg, image_url, image_path)

        if stop_event.is_set():
            raise RuntimeError("worker_stop_requested")

        report(50, "Loading model")
        model = YOLO(model_path)
        log.info("infer_test_model classes=%d names=%s", len(model.names or {}), list((model.names or {}).values()))

        report(70, "Running inference")
        t0 = time.monotonic()
        # YOLO26 defaults to end2end=True (NMS-free one-to-one head) which gives very
        # low confidence scores. Force one-to-many + NMS head (same as training mAP eval)
        # by setting the attribute directly — works across all ultralytics versions.
        # YOLO26 end2end=True (NMS-free one-to-one head) gives ~0.7% max confidence.
        # Scan ALL submodules for end2end attribute and disable each one found.
        _disabled = []
        if hasattr(model, "model"):
            for _name, _mod in model.model.named_modules():
                if hasattr(_mod, "end2end") and getattr(_mod, "end2end"):
                    _mod.end2end = False
                    _disabled.append(f"{_name or 'root'}({type(_mod).__name__})")
        if _disabled:
            log.info("infer_test_end2end_disabled modules=%s", _disabled)
        else:
            log.info("infer_test_no_end2end_found")
        results = model(image_path, conf=confidence, verbose=False)
        inference_ms = int((time.monotonic() - t0) * 1000)

        detections = []
        image_width = 0
        image_height = 0

        if results and len(results) > 0:
            r = results[0]

            if r.orig_shape is not None:
                image_height = int(r.orig_shape[0])
                image_width = int(r.orig_shape[1])

            if r.boxes is not None and len(r.boxes) > 0:
                boxes = r.boxes
                for i in range(len(boxes)):
                    xyxy = boxes.xyxy[i].cpu().numpy()
                    cls_idx = int(boxes.cls[i].cpu().numpy())
                    conf_val = float(boxes.conf[i].cpu().numpy())
                    label = model.names.get(cls_idx, str(cls_idx))

                    detections.append({
                        "label": label,
                        "confidence": round(conf_val, 4),
                        "bbox": [
                            round(float(xyxy[0]), 2),
                            round(float(xyxy[1]), 2),
                            round(float(xyxy[2]), 2),
                            round(float(xyxy[3]), 2),
                        ],
                    })

        result_json = {
            "detections": detections,
            "imageWidth": image_width,
            "imageHeight": image_height,
            "inferenceMs": inference_ms,
        }

        report(100, f"Inference complete: {len(detections)} detection(s) in {inference_ms}ms")
        log.info("infer_test_done detections=%d inferenceMs=%d", len(detections), inference_ms)

        return {"artifacts": [], "resultJson": result_json}

    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def _download_file(cfg, url: str, dest: str) -> None:
    """Download a file from a presigned URL to a local path."""
    try:
        resp = requests.get(url, stream=True, verify=_tls_verify(cfg), timeout=300)
        resp.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in resp.iter_content(chunk_size=65536):
                f.write(chunk)
    except requests.RequestException:
        raise RuntimeError("artifact download failed; check TLS trust and object access") from None
