"""Jobs — mirrors frontend-v2's `lib/jobsApi.ts`."""

from __future__ import annotations

from typing import Literal

from ..app import mcp
from ..client import call

ModelSize = Literal["n", "s", "m", "l", "x"]


@mcp.tool
def list_jobs(project_key: str) -> list[dict]:
    """List training/prediction jobs in a project, newest first (status, progress, error)."""
    return call("GET", f"/projects/{project_key}/jobs")


@mcp.tool
def get_job(job_id: str) -> dict:
    """Get one job's current status/progress by id (job id is globally unique, not project-scoped)."""
    return call("GET", f"/jobs/{job_id}")


@mcp.tool
def trigger_training(
    project_key: str,
    dataset_id: str,
    model_size: ModelSize = "s",
    epochs: int = 100,
) -> dict:
    """Queue a YOLO detection training run over a dataset. Returns the created job (poll with
    get_job). `model_size` follows Ultralytics' n/s/m/l/x scale (nano to extra-large) — bigger
    trains slower and needs more GPU memory but is generally more accurate. This actually launches
    real GPU work on a real worker; only call it when the user has clearly asked to start training,
    not to "check" or "test" something."""
    return call(
        "POST",
        f"/projects/{project_key}/jobs",
        json={"job_type": "train_detect", "dataset_id": dataset_id, "epochs": epochs, "model_size": model_size},
    )


@mcp.tool
def trigger_autolabel(
    project_key: str,
    dataset_id: str,
    model_version_id: str,
    confidence: float | None = None,
) -> dict:
    """Run a trained model over a dataset's un-annotated images and write its detections in as real
    annotations (`source: "ai_assist"`). Returns the created job (poll with get_job). Re-running
    this on the same dataset currently stacks duplicate boxes rather than replacing them (a known
    backend defect, tracked in plan.md as BUG-08) — warn the user if they're about to re-run it on
    a dataset they've already auto-labeled."""
    body: dict = {
        "job_type": "predict",
        "dataset_id": dataset_id,
        "model_version_id": model_version_id,
        "save_annotations": True,
    }
    if confidence is not None:
        body["confidence"] = confidence
    return call("POST", f"/projects/{project_key}/jobs", json=body)
