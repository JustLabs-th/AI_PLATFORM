# AI Worker - Engineering Guide

## Purpose

`ai-worker` is the GPU compute plane. It is a stateless, pull-based Python worker that claims
training/prediction jobs from the AI Service, executes them with bounded concurrency, reports
progress, and uploads verified artifacts.

Stack: Python, Docker, YOLO/Ultralytics + ONNX export. Source lives in `python-worker/`.

A job is not complete merely because a process exited. Prioritize reproducibility, honest progress
reporting, and safe artifact handling.

## Required Project Files

Before starting implementation:

1. Read the workspace `../CLAUDE.md` and `../rule.md`.
2. Read `../plan.md` for current status and the active work item.
3. Update `../plan.md` after completing verified work.

## Core Principles

- **Pull-based, no inbound ports.** The worker calls the control plane; the control plane never
  connects to the worker. Auth is a shared `SERVICE_TOKEN`.
- **Stateless and horizontally scalable.** No local state is authoritative; everything needed to
  run a job is fetched, and results are uploaded back. Any worker instance is interchangeable.
- **Bounded concurrency.** Respect `MAX_CONCURRENT_JOBS`; never oversubscribe the GPU.
- **Honest reporting.** Report real progress, epoch metrics, and terminal state
  (complete/failed) — do not report success on partial or failed work.

## Layout

```text
python-worker/
  main.py            entrypoint: config, registration, heartbeat + job-poll loops
  requirements.txt
  worker/
    config.py        env-driven configuration
    registry.py      worker registration with the control plane
    heartbeat.py     idle/busy + progress heartbeat
    job_poller.py    claim assigned jobs
    job_runner.py    execute with bounded concurrency, report progress/results
    http_client.py   control-plane HTTP contract (SERVICE_TOKEN auth)
    dataset.py       dataset download + split/label validation
    logging.py       JSON structured logs
    jobs/            job implementations (train_yolo, train_verify, predict,
                     predict_video, infer_test, augment_detect)
```

## Job Contract

- Claim → execute → report is atomic per job; a job must reach a terminal state or be safely
  reclaimable after a crash.
- Validate dataset splits and labels **before** expensive training; fail fast with a clear reason
  rather than training on invalid data.
- Prediction annotations are associated with their job ID so they remain traceable and separable
  from ground truth.
- Upload artifacts with checksums; do not mark a job complete until artifacts are safely stored.

## Environment Variables

Required: `WORKER_KEY`, `WORKER_TYPE` (`training|export|verify`), `SERVER_BASE_URL`,
`SERVICE_TOKEN`.
Optional: `HEARTBEAT_SEC` (30), `JOB_POLL_SEC` (5), `MAX_CONCURRENT_JOBS` (1), `WORK_DIR` (`/work`).

## Security

- Never commit or log the `SERVICE_TOKEN` or signed artifact URLs.
- Only pull packages/artifacts the control plane authorizes; do not fetch arbitrary URLs.
- Emit structured, secret-redacted JSON logs.

## Verification

For every meaningful change:

1. Run the worker's tests / fixtures where present.
2. Exercise the changed job type against a small fixture dataset.
3. Confirm progress, terminal state, and artifact upload behave correctly, including the
   failure/cancellation path.

## Definition of Done

- job reaches a correct terminal state and is crash-reclaimable;
- invalid datasets fail before training;
- artifacts uploaded with checksums and associated job IDs;
- concurrency limits respected; no secrets in logs;
- `../plan.md` updated with delivered behavior and known limitations.
