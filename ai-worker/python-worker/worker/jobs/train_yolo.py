import json
import logging
import os
import time
import yaml
from pathlib import Path
from typing import Any, Callable, Optional

from worker.config import load_config
from worker.dataset import download_dataset, validate_dataset_split
from worker.utils import ensure_dir, file_size, sha256_file

log = logging.getLogger("train_yolo")

MODELS_DIR = Path(__file__).resolve().parent / "models"

MODEL_ARCH_MAP = {
    "yolo26n": str(MODELS_DIR / "yolo26n.pt"),
    "yolo26s": str(MODELS_DIR / "yolo26s.pt"),
    "yolo26m": str(MODELS_DIR / "yolo26m.pt"),
    "yolo26l": str(MODELS_DIR / "yolo26l.pt"),
    "yolo26x": str(MODELS_DIR / "yolo26x.pt"),
}


def _artifact_entry(path: str, name: str, content_type: str) -> dict[str, Any]:
    return {
        "name": name,
        "path": path,
        "sizeBytes": file_size(path),
        "sha256": sha256_file(path),
        "contentType": content_type,
    }



def train_detect_job(
    payload: dict[str, Any],
    report: Callable[[int, str, Optional[dict[str, Any]]], None],
    stop_event,
) -> dict[str, Any]:
    """YOLO detection training job with real Ultralytics training."""
    from ultralytics import YOLO

    cfg = load_config()

    run_id = str(payload.get("runId") or int(time.time()))
    dataset_id = payload.get("datasetId")
    if not dataset_id:
        raise RuntimeError("datasetId is required in payload")

    artifacts_root = os.getenv("ARTIFACT_DIR", "/artifacts")
    out_dir = Path(artifacts_root) / f"train_detect_{run_id}"
    ensure_dir(str(out_dir))

    epochs = int(payload.get("epochs") or 20)
    epochs = max(1, min(epochs, 300))
    batch_size = int(payload.get("batchSize") or 16)
    img_size = int(payload.get("imgsz") or 640)

    # Accept both "n"/"s"/"m"/"l"/"x" (frontend model_size) and full arch names
    raw_size = payload.get("model_size") or payload.get("model") or "s"
    if len(raw_size) == 1 and raw_size in "nsmlx":
        model_arch = f"yolo26{raw_size}"
    else:
        model_arch = raw_size  # assume full arch name was passed

    ultralytics_model = MODEL_ARCH_MAP.get(model_arch, MODEL_ARCH_MAP["yolo26s"])

    negative_ratio = float(payload.get("negativeRatio") or 0.0)
    negative_ratio = max(0.0, min(1.0, negative_ratio))

    aug_config = payload.get("augmentation") or {}
    has_augmentation = bool(
        aug_config.get("enabled") and aug_config.get("transforms")
    )

    report(0, f"downloading dataset {dataset_id}")

    if has_augmentation:
        # Step 1: Download dataset before augmentation
        data_yaml = download_dataset(cfg, dataset_id, run_id, negative_ratio=negative_ratio)
        validate_dataset_split(data_yaml)
        report(5, "dataset ready, starting augmentation")

        if stop_event.is_set():
            raise RuntimeError("worker_stop_requested")

        # Step 2: Run augmentation pre-pass (progress maps 0-100 → 6-10)
        from worker.jobs.augment_detect import augment_detect_job as _augment
        report(6, "running pre-training augmentation")
        try:
            aug_result = _augment(
                {
                    "datasetId": dataset_id,
                    "countPerImage": int(aug_config.get("countPerImage") or 20),
                    "transforms": aug_config["transforms"],
                },
                lambda p, msg, *a: report(6 + int(p * 0.04), f"augment: {msg}"),
                stop_event,
            )
            report(10, f"augmentation done — {aug_result.get('uploaded', 0)} images added")
        except Exception as e:
            log.warning("train_detect: augmentation failed, continuing without: %s", e)

        if stop_event.is_set():
            raise RuntimeError("worker_stop_requested")

        # Step 3: Re-download dataset so training uses the expanded set
        data_yaml = download_dataset(cfg, dataset_id, run_id, negative_ratio=negative_ratio)
        split_stats = validate_dataset_split(data_yaml)
        report(12, f"dataset ready (with augmented images) — "
               f"train {split_stats['train_images']}img/{split_stats['train_instances']}inst "
               f"val {split_stats['val_images']}img/{split_stats['val_instances']}inst, starting training")
    else:
        # No augmentation — original flow
        data_yaml = download_dataset(cfg, dataset_id, run_id, negative_ratio=negative_ratio)
        split_stats = validate_dataset_split(data_yaml)
        report(5, f"dataset ready — "
               f"train {split_stats['train_images']}img/{split_stats['train_instances']}inst "
               f"val {split_stats['val_images']}img/{split_stats['val_instances']}inst, starting training")

    if stop_event.is_set():
        raise RuntimeError("worker_stop_requested")

    with open(data_yaml, encoding="utf-8") as dataset_file:
        dataset_config = yaml.safe_load(dataset_file) or {}
    class_names = dataset_config.get("names") or []
    if isinstance(class_names, dict):
        class_names = [class_names[key] for key in sorted(class_names, key=lambda value: int(value))]
    class_names = [str(name) for name in class_names]
    if not class_names:
        raise RuntimeError("dataset has no class names")

    if split_stats["train_images"] < 10:
        log.warning(
            "dataset_too_small: train=%d val=%d — recommend ≥10 train images for reliable metrics",
            split_stats["train_images"], split_stats["val_images"],
        )

    # Load pretrained model
    model = YOLO(ultralytics_model)

    total_epochs = epochs
    last_reported_epoch = [0]

    # Training progress baseline differs depending on whether augmentation ran
    train_start_prog = 12 if has_augmentation else 5

    def on_train_epoch_end(trainer):
        if stop_event.is_set():
            raise RuntimeError("worker_stop_requested")

        current_epoch = trainer.epoch + 1
        last_reported_epoch[0] = current_epoch

        prog = train_start_prog + int((current_epoch / total_epochs) * (92 - train_start_prog))

        metrics = {"epoch": current_epoch, "epochs": total_epochs}

        if hasattr(trainer, "loss") and trainer.loss is not None:
            try:
                raw = float(trainer.loss.mean().item()) if hasattr(trainer.loss, "mean") else float(trainer.loss)
                # trainer.loss is total batch loss; normalize per image
                bs = max(int(getattr(trainer, "batch_size", 1)), 1)
                metrics["loss"] = round(raw / bs, 4)
            except Exception:
                pass

        if hasattr(trainer, "metrics") and trainer.metrics:
            m = trainer.metrics
            if "metrics/mAP50(B)" in m:
                metrics["mAP50"] = round(float(m["metrics/mAP50(B)"]), 4)
            if "metrics/mAP50-95(B)" in m:
                metrics["mAP5095"] = round(float(m["metrics/mAP50-95(B)"]), 4)
            if "metrics/precision(B)" in m:
                metrics["precision"] = round(float(m["metrics/precision(B)"]), 4)
            if "metrics/recall(B)" in m:
                metrics["recall"] = round(float(m["metrics/recall(B)"]), 4)
            if "val/box_loss" in m:
                metrics["val_loss"] = round(float(m["val/box_loss"]), 4)

        report(prog, f"epoch {current_epoch}/{total_epochs}", metrics)

    model.add_callback("on_train_epoch_end", on_train_epoch_end)

    # Read per-job augmentation overrides from payload (all optional)
    aug = payload.get("augConfig") or {}
    hsv_h     = float(aug.get("hsv_h",     0.015))  # hue jitter
    hsv_s     = float(aug.get("hsv_s",     0.7))    # saturation jitter
    hsv_v     = float(aug.get("hsv_v",     0.5))    # brightness jitter
    translate = float(aug.get("translate", 0.2))    # random crop/shift
    scale     = float(aug.get("scale",     0.5))    # random zoom
    fliplr    = float(aug.get("fliplr",    0.5))    # horizontal flip
    flipud    = float(aug.get("flipud",    0.0))    # vertical flip — off by default
    mosaic    = float(aug.get("mosaic",    1.0))    # mosaic (best for small datasets)
    mixup     = float(aug.get("mixup",     0.05))   # slight mixup
    shear     = float(aug.get("shear",     0.0))    # shear — off
    degrees   = 0.0                                 # rotation always disabled

    # Train
    project_dir = str(out_dir / "runs")
    results = model.train(
        data=data_yaml,
        epochs=epochs,
        batch=batch_size,
        imgsz=img_size,
        project=project_dir,
        name="train",
        exist_ok=True,
        verbose=False,
        # Augmentation
        degrees=degrees,
        translate=translate,
        scale=scale,
        shear=shear,
        fliplr=fliplr,
        flipud=flipud,
        hsv_h=hsv_h,
        hsv_s=hsv_s,
        hsv_v=hsv_v,
        mosaic=mosaic,
        mixup=mixup,
    )

    report(92, "training complete, collecting artifacts")

    # Locate best.pt
    train_dir = Path(project_dir) / "train"
    weights_dir = train_dir / "weights"
    best_pt_src = weights_dir / "best.pt"
    weights_used = "best.pt"
    if not best_pt_src.exists():
        # No validation-selected checkpoint; ship the final epoch, and say so.
        best_pt_src = weights_dir / "last.pt"
        weights_used = "last.pt"
        log.warning("best_pt_missing_using_last_pt")
    if not best_pt_src.exists():
        raise RuntimeError(f"no model weights found in {weights_dir}")

    import shutil

    best_pt = out_dir / "best.pt"
    shutil.copy2(str(best_pt_src), str(best_pt))

    # Export to ONNX
    report(93, "exporting to ONNX")
    onnx_path: Optional[Path] = None
    onnx_error = ""
    try:
        export_model = YOLO(str(best_pt))
        # DeepStream batches frames from every camera through one nvinfer
        # instance. Keep the ONNX batch axis dynamic so the Jetson can build
        # a device-specific TensorRT engine for the deployment's camera count.
        exported = export_model.export(format="onnx", imgsz=img_size, dynamic=True)
        onnx_path = Path(str(exported))
        report(96, "ONNX export complete")
    except Exception as e:
        # Not fatal: Jetson/DeepStream deploys build their engine from best.pt.
        # Mobile Edges need the ONNX, so the result records the failure.
        onnx_error = str(e)[:300]
        log.warning("onnx_export_failed: %s", e)

    # Collect final metrics
    final_metrics: dict[str, Any] = {
        "status": "ok",
        "summary": {
            "epochs": epochs,
            "batchSize": batch_size,
            "imgSize": img_size,
            "modelArch": model_arch,
            "ultralytics_model": ultralytics_model,
        },
        "weights": weights_used,
        "onnx_exported": onnx_path is not None and onnx_path.exists(),
    }
    if onnx_error:
        final_metrics["onnx_error"] = onnx_error

    if results and hasattr(results, "results_dict"):
        rd = results.results_dict
        final_metrics["validation"] = {
            k: round(float(v), 4) if isinstance(v, (int, float)) else v for k, v in rd.items()
        }

    metrics_json = out_dir / "metrics.json"
    with open(metrics_json, "w", encoding="utf-8") as f:
        json.dump(final_metrics, f, ensure_ascii=False, indent=2)

    report(100, "completed")

    artifacts = [
        _artifact_entry(str(best_pt), "best.pt", "application/octet-stream"),
        _artifact_entry(str(metrics_json), "metrics.json", "application/json"),
    ]
    if onnx_path and onnx_path.exists():
        artifacts.append(_artifact_entry(str(onnx_path), "best.onnx", "application/octet-stream"))

    return {
        "artifacts": artifacts,
        "resultJson": {
            **final_metrics,
            "output_metadata": {"class_names": class_names},
        },
        "cleanup_dirs": [
            str(Path(cfg.work_dir) / f"train_{run_id}"),
            str(out_dir),
        ],
    }
