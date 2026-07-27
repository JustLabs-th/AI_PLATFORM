import json
import os
import time
from pathlib import Path
from typing import Any, Callable, Optional

from worker.config import load_config
from worker.dataset import download_verify_dataset
from worker.utils import ensure_dir, file_size, sha256_file


def _artifact_entry(path: str, name: str, content_type: str) -> dict[str, Any]:
    return {
        "name": name,
        "path": path,
        "sizeBytes": file_size(path),
        "sha256": sha256_file(path),
        "contentType": content_type,
    }


def train_verify_job(
    payload: dict[str, Any],
    report: Callable[[int, str, Optional[dict[str, Any]]], None],
    stop_event,
) -> dict[str, Any]:
    """
    Verification training job (REAL).
    Uses labels: verify_ok / verify_invalid (image-level derived from annotations).

    Payload:
      - datasetId: UUID (required)
      - runId: str (optional)
      - epochs: int (default 10)
      - batchSize: int (default 32)
      - lr: float (default 1e-3)
      - imgSize: int (default 224)
      - arch: "resnet18" | "mobilenet_v3_small" (default resnet18)

    Artifacts:
      - best.pt
      - metrics.json
    """
    cfg = load_config()

    run_id = str(payload.get("runId") or int(time.time()))
    dataset_id = payload.get("datasetId")
    if not dataset_id:
        raise RuntimeError("datasetId is required in payload")

    # Keep artifact behavior consistent with other jobs in this repo
    out_dir = Path(cfg.work_dir) / f"verify_{run_id}" / "train"


    ensure_dir(str(out_dir))

    epochs = max(1, min(int(payload.get("epochs") or 10), 200))
    batch_size = max(1, min(int(payload.get("batchSize") or 32), 256))
    lr = float(payload.get("lr") or 1e-3)
    img_size = max(64, min(int(payload.get("imgSize") or 224), 640))
    arch = str(payload.get("arch") or "resnet18")

    report(0, f"downloading verify dataset {dataset_id}")

    # Dataset: prepared under work_dir
    ds_root = Path(download_verify_dataset(cfg, dataset_id, run_id))
    train_dir = ds_root / "train"
    val_dir = ds_root / "val"

    if stop_event.is_set():
        raise RuntimeError("worker_stop_requested")

    report(10, "dataset ready, building model", {"imgSize": img_size, "arch": arch})

    # Lazy imports (so worker can still start even if verify deps missing)
    try:
        import torch
        import torch.nn as nn
        import torch.optim as optim
        from torch.utils.data import DataLoader
        from torchvision import datasets, transforms, models
    except Exception as e:
        raise RuntimeError(f"verify_deps_missing: {e}")

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    tfm_train = transforms.Compose(
        [
            transforms.Resize((img_size, img_size)),
            transforms.RandomHorizontalFlip(p=0.3),
            transforms.ColorJitter(brightness=0.1, contrast=0.1, saturation=0.05),
            transforms.ToTensor(),
        ]
    )
    tfm_val = transforms.Compose(
        [
            transforms.Resize((img_size, img_size)),
            transforms.ToTensor(),
        ]
    )

    train_set = datasets.ImageFolder(str(train_dir), transform=tfm_train)
    val_set = datasets.ImageFolder(str(val_dir), transform=tfm_val)

    # Expect exactly 2 classes: invalid, ok (folder names)
    if set(train_set.classes) != {"ok", "invalid"}:
        raise RuntimeError(f"verify dataset must have folders ok/invalid. got={train_set.classes}")

    train_loader = DataLoader(train_set, batch_size=batch_size, shuffle=True, num_workers=2)
    val_loader = DataLoader(val_set, batch_size=batch_size, shuffle=False, num_workers=2)

    # Build model
    if arch == "mobilenet_v3_small":
        model = models.mobilenet_v3_small(weights=models.MobileNet_V3_Small_Weights.DEFAULT)
        model.classifier[-1] = nn.Linear(model.classifier[-1].in_features, 2)
    else:
        model = models.resnet18(weights=models.ResNet18_Weights.DEFAULT)
        model.fc = nn.Linear(model.fc.in_features, 2)

    model = model.to(device)

    criterion = nn.CrossEntropyLoss()
    optimizer = optim.AdamW(model.parameters(), lr=lr)

    best_acc = 0.0
    best_pt = out_dir / "best.pt"

    report(15, "training started", {"epochs": epochs, "batchSize": batch_size, "lr": lr})

    # Train loop
    for ep in range(1, epochs + 1):
        if stop_event.is_set():
            raise RuntimeError("worker_stop_requested")

        model.train()
        running_loss = 0.0
        steps = 0

        for x, y in train_loader:
            x = x.to(device)
            y = y.to(device)

            optimizer.zero_grad()
            logits = model(x)  # ✅ จุดเรียกใช้ model จริง (forward pass)
            loss = criterion(logits, y)
            loss.backward()
            optimizer.step()

            running_loss += float(loss.item())
            steps += 1

        avg_loss = running_loss / max(steps, 1)

        # Validate
        model.eval()
        correct = 0
        total = 0
        with torch.no_grad():
            for x, y in val_loader:
                x = x.to(device)
                y = y.to(device)
                logits = model(x)
                pred = torch.argmax(logits, dim=1)
                correct += int((pred == y).sum().item())
                total += int(y.numel())

        acc = correct / max(total, 1)

        # Save best checkpoint
        if acc >= best_acc:
            best_acc = acc
            torch.save(
                {
                    "arch": arch,
                    "imgSize": img_size,
                    "state_dict": model.state_dict(),
                    "classes": train_set.classes,  # ["invalid","ok"] order depends on ImageFolder; we enforce set above
                },
                str(best_pt),
            )

        prog = 15 + int((ep / epochs) * 75)  # 15..90
        report(
            prog,
            f"epoch {ep}/{epochs}",
            {"epoch": ep, "epochs": epochs, "loss": round(avg_loss, 6), "valAcc": round(best_acc, 6)},
        )

    report(92, "writing metrics")

    metrics = {
        "status": "ok",
        "summary": {
            "datasetId": dataset_id,
            "runId": run_id,
            "epochs": epochs,
            "batchSize": batch_size,
            "lr": lr,
            "imgSize": img_size,
            "arch": arch,
            "bestValAcc": best_acc,
        },
        "labels": {"ok": "verify_ok", "invalid": "verify_invalid"},
        "payload": payload,
    }

    metrics_json = out_dir / "metrics.json"
    with open(metrics_json, "w", encoding="utf-8") as f:
        json.dump(metrics, f, ensure_ascii=False, indent=2)

    report(100, "completed", {"bestValAcc": round(best_acc, 6)})

    return {
        "artifacts": [
            _artifact_entry(str(best_pt), "best.pt", "application/octet-stream"),
            _artifact_entry(str(metrics_json), "metrics.json", "application/json"),
        ],
        "cleanup_dirs": [str(Path(cfg.work_dir) / f"verify_{run_id}")],
    }
