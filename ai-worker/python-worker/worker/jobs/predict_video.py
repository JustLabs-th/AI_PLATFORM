"""Predict video job: run YOLO inference frame-by-frame and produce an annotated .mp4."""

import logging
import os
import shutil
import tempfile
from typing import Any, Callable, Optional

import requests

from worker.config import load_config
from worker.dataset import _tls_verify

log = logging.getLogger("predict_video_job")


def predict_video_job(
    payload: dict[str, Any],
    report: Callable[[int, str, Optional[dict[str, Any]]], None],
    stop_event,
) -> dict[str, Any]:
    import cv2
    from ultralytics import YOLO

    cfg = load_config()

    video_url = payload.get("videoDownloadUrl")
    if not video_url:
        raise RuntimeError("videoDownloadUrl is required in payload")

    model_url = payload.get("modelDownloadUrl")
    if not model_url:
        raise RuntimeError("modelDownloadUrl is required in payload")

    confidence = float(payload.get("confidence") or 0.5)

    # A `with tempfile.TemporaryDirectory()` block deletes tmpdir the instant
    # this function returns — but the returned artifact's file path is only
    # read AFTER return, by job_runner.py's `_upload_artifacts` (see
    # `cleanup_dirs` in the JobRunner contract, e.g. train_yolo.py/
    # train_verify.py). Using an auto-deleting context manager here made
    # every predict_video job fail the upload with
    # `FileNotFoundError: .../annotated.mp4` — confirmed live, the output
    # video was already gone by the time the uploader tried to open it. Using
    # plain mkdtemp() + returning it in "cleanup_dirs" lets job_runner.py
    # clean it up only after the upload finishes; a raised exception cleans
    # up immediately here instead, since job_runner.py's cleanup only reads
    # cleanup_dirs from a *successful* handler return.
    tmpdir = tempfile.mkdtemp(prefix="predict_video_")
    try:
        model_path = os.path.join(tmpdir, "model.pt")
        video_path = os.path.join(tmpdir, "input.mp4")
        output_path = os.path.join(tmpdir, "annotated.mp4")

        report(5, "Downloading model weights")
        _download_file(cfg, model_url, model_path)

        report(10, "Downloading video")
        _download_file(cfg, video_url, video_path)

        report(15, "Loading model")
        model = YOLO(model_path)

        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise RuntimeError("failed to open video file")

        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        out = cv2.VideoWriter(output_path, fourcc, fps, (width, height))

        report(20, f"Processing video: {total_frames} frames at {fps:.1f} fps")

        processed = 0
        try:
            while True:
                if stop_event.is_set():
                    break
                ret, frame = cap.read()
                if not ret:
                    break

                try:
                    try:
                        results = model(frame, conf=confidence, verbose=False, end2end=False)
                    except TypeError:
                        results = model(frame, conf=confidence, verbose=False)
                    annotated = results[0].plot()
                except Exception as e:
                    log.warning("frame_inference_failed", extra={"frame": processed, "error": str(e)})
                    annotated = frame

                out.write(annotated)
                processed += 1

                if total_frames > 0 and processed % max(1, total_frames // 20) == 0:
                    pct = 20 + int((processed / total_frames) * 75)
                    report(min(pct, 95), f"Processed {processed}/{total_frames} frames")
        finally:
            cap.release()
            out.release()

        report(97, "Video processing complete, uploading result")

        return {
            "artifacts": [
                {
                    "path": output_path,
                    "name": "annotated.mp4",
                    "contentType": "video/mp4",
                }
            ],
            "cleanup_dirs": [tmpdir],
        }
    except Exception:
        shutil.rmtree(tmpdir, ignore_errors=True)
        raise


def _download_file(cfg, url: str, dest: str) -> None:
    try:
        resp = requests.get(url, stream=True, timeout=600, verify=_tls_verify(cfg))
        resp.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in resp.iter_content(chunk_size=65536):
                f.write(chunk)
    except requests.RequestException:
        raise RuntimeError("artifact download failed; check TLS trust and object access") from None
