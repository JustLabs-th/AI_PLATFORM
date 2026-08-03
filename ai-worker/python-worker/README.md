# python-worker (Phase 2)

Production-ready **compute plane** worker for just-mango-ai.

- **Python only**
- Runs in **Docker**
- **No inbound ports** (pull-based jobs)
- Scales horizontally (stateless, job-based)
- Auth via `SERVICE_TOKEN` (shared secret/token)
- JSON structured logs

> Note: Job execution is **simulation-first** (lightweight), but produces real artifacts and follows the control-plane HTTP contract.

---

## Responsibilities

- Register worker with control plane
- Send heartbeat (idle/busy + progress)
- Pull jobs (control plane assigns)
- Execute jobs with bounded concurrency
- Report job progress + completion (artifacts)

---

## Environment Variables

Required:

- `WORKER_KEY` (string, unique)
- `WORKER_TYPE` (`training|export|verify`)
- `SERVER_BASE_URL` (e.g. `http://project-service:8082` or gateway URL)
- `SERVICE_TOKEN` (shared auth token)

Optional:

- `HEARTBEAT_SEC` (default `30`)
- `JOB_POLL_SEC` (default `5`)
- `MAX_CONCURRENT_JOBS` (default `1`)
- `WORK_DIR` (default `/work`)
- `ARTIFACT_DIR` (default `/artifacts`)
- `JOB_CANCEL_GRACE_SEC` (default `30`) (best-effort cooperative)
- `LOG_LEVEL` (default `INFO`)
- `TLS_VERIFY` (default `true`)
- `TLS_CA_BUNDLE` (private CA PEM path; preferred over disabling verification)
- `HTTP_TIMEOUT_SEC`, `HTTP_MAX_RETRIES`, and bounded backoff settings
- `STARTUP_RETRY_SEC` (registration retry interval)
- `MAX_DOWNLOAD_BYTES` (per-image download limit; default 100 MiB)

---

## Control Plane HTTP Contract

The worker **calls** these endpoints (no server inside worker):

1) Register

`POST {SERVER_BASE_URL}/v1/workers/register`

Body:
```json
{
  "workerKey": "...",
  "workerType": "training",
  "capabilities": {
    "gpu": false,
    "memoryMb": 4096,
    "frameworks": ["yolo","onnx"]
  }
}
```

2) Heartbeat

`POST {SERVER_BASE_URL}/v1/workers/{worker_id}/heartbeat`

Body:
```json
{
  "ts": "2026-01-18T01:02:03Z",
  "status": "idle",
  "currentJobId": null,
  "progress": 0
}
```

3) Pull job

`POST {SERVER_BASE_URL}/v1/workers/{worker_id}/jobs/pull`

Body:
```json
{
  "maxJobs": 1,
  "supportedJobTypes": ["train_detect","train_verify","export_onnx"]
}
```

Response:
```json
{
  "jobs": [
    {"jobId": "...", "jobType": "train_detect", "payload": {}}
  ]
}
```

4) Report progress

`POST {SERVER_BASE_URL}/v1/jobs/{job_id}/progress`

Body:
```json
{
  "progress": 0,
  "message": "starting",
  "metrics": {"epoch": 1}
}
```

5) Report result

`POST {SERVER_BASE_URL}/v1/jobs/{job_id}/complete`

Body:
```json
{
  "status": "success",
  "artifacts": [
    {
      "name": "best.pt",
      "path": "/artifacts/train_detect_1700000000/best.pt",
      "sizeBytes": 12345,
      "sha256": "...",
      "contentType": "application/octet-stream"
    }
  ]
}
```

Auth:
- Worker sends `Authorization: Bearer {SERVICE_TOKEN}` on every request.

Timeouts/retry:
- Outbound HTTP requests use timeouts + retry/backoff for transient failures.

---

## Job Types (Worker Side)

### A) `train_detect` (YOLO training)

**Simulation-first** epoch loop that writes artifacts:
- `best.pt`
- `metrics.json`

Payload (suggested):
```json
{
  "datasetId": "...",
  "datasetPath": "/work/datasets/ds1",
  "model": "yolo11n.pt",
  "imgsz": 640,
  "epochs": 50,
  "params": {"lr0": 0.01}
}
```

Artifacts output folder:
- `${ARTIFACT_DIR}/train_detect_<runId>/`

### B) `train_verify` (verification training)

Same pattern as `train_detect`, intended for camera verification models.

Artifacts:
- `best.pt`
- `metrics.json`

### C) `export_onnx`

Simulation-first conversion that writes:
- `model.onnx`
- `metadata.json`

Payload (suggested):
```json
{
  "checkpointPath": "/artifacts/train_detect_1700000000/best.pt",
  "opset": 12,
  "imgsz": 640,
  "dynamic": false
}
```

Artifacts output folder:
- `${ARTIFACT_DIR}/export_onnx_<runId>/`

---

## Run (Docker)

Build:
```bash
docker build -t just-mango-ai-python-worker:phase2 .
```

Run:
```bash
docker run --rm \
  -e WORKER_KEY=worker-001 \
  -e WORKER_TYPE=training \
  -e SERVER_BASE_URL=http://project-service:8084 \
  -e SERVICE_TOKEN=dev-token \
  -e HEARTBEAT_SEC=30 \
  -e JOB_POLL_SEC=5 \
  -e MAX_CONCURRENT_JOBS=1 \
  -v $(pwd)/work:/work \
  -v $(pwd)/artifacts:/artifacts \
  just-mango-ai-python-worker:phase2
```

Stop:
- Send SIGTERM (docker stop). Worker stops polling, keeps best-effort reporting, and waits for in-flight jobs.

---

## Folder Structure

```
python-worker/
  main.py
  worker/
    config.py
    logging.py
    http_client.py
    registry.py
    heartbeat.py
    job_poller.py
    job_runner.py
    utils.py
    jobs/
      train_yolo.py
      train_verify.py
      export_onnx.py
  requirements.txt
  Dockerfile
  README.md
```
