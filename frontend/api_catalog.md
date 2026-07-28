# AI Service — API Reference

**Base URL**: `https://192.168.89.15/api/ai`  
**Auth**: `Authorization: Bearer <access_token>` (ยกเว้น route ที่ระบุว่า public)  
**Content-Type**: `application/json` (ยกเว้น multipart route)

---

## Auth

### `POST /v1/auth/login` — public
เข้าสู่ระบบ คืน access token (อายุ 1 ชั่วโมง) + refresh token (อายุ 7 วัน)

**Body**
```json
{ "employee_id": "015298", "password": "changeme123" }
```

**Response**
```json
{
  "access_token": "<jwt>",
  "refresh_token": "<opaque>",
  "expires_in": 3600
}
```

**JWT Payload** (decode จาก access_token)
```json
{
  "sub": "<user_uuid>",
  "employee_id": "015298",
  "name": "ชื่อผู้ใช้",
  "is_admin": false
}
```

---

### `POST /v1/auth/refresh` — public
ต่ออายุ access token โดยใช้ refresh token (token rotation — refresh token เก่าถูก revoke ทันที ได้อันใหม่มาแทน)

**Body**
```json
{ "refresh_token": "<opaque>" }
```

**Response** — เหมือน login

---

### `POST /v1/auth/logout` — JWT
ยกเลิก refresh token ปัจจุบัน (server-side revoke)

**Body**
```json
{ "refresh_token": "<opaque>" }
```

---

### `GET /v1/auth/me` — JWT
ดึงข้อมูล user ที่ login อยู่

**Response**
```json
{
  "id": "<uuid>",
  "employee_id": "015298",
  "name": "ชื่อผู้ใช้",
  "is_system_admin": false,
  "is_active": true,
  "created_at": "...",
  "updated_at": "..."
}
```

---

### `POST /v1/auth/setup` — public (ใช้ได้ครั้งเดียว)
สร้าง system admin คนแรก ถ้ามี admin อยู่แล้วในระบบจะ return **409 Conflict**

**Body**
```json
{ "employee_id": "015298", "name": "Admin Name", "password": "min6chars" }
```

---

## Users _(admin only)_

### `GET /v1/users`
ดึงรายชื่อ user ทั้งหมด

**Query**: `?limit=20&offset=0`

**Response**
```json
{ "data": [ { "id": "...", "employee_id": "...", "name": "...", "is_system_admin": false, "is_active": true, ... } ], "total": 10 }
```

---

### `POST /v1/users`
สร้าง user ใหม่

**Body**
```json
{
  "employee_id": "016252",
  "name": "ชื่อพนักงาน",
  "password": "min6chars",
  "is_system_admin": false
}
```

---

### `PUT /v1/users/{id}`
แก้ไขชื่อ หรือเปลี่ยน admin flag

**Body**
```json
{ "name": "ชื่อใหม่", "is_system_admin": true }
```

---

### `POST /v1/users/{id}/reset-password`
Reset รหัสผ่านของ user (ไม่ต้องรู้รหัสเดิม)

**Body**
```json
{ "password": "newpassword" }
```

---

### `DELETE /v1/users/{id}`
Deactivate user (`is_active = false`) — ไม่ได้ลบออกจาก DB, user login ไม่ได้อีก

---

## Projects

### `GET /v1/projects`
ดึงรายการโปรเจคที่ caller เข้าถึงได้
- admin → เห็นทั้งหมด
- user ทั่วไป → เห็นเฉพาะโปรเจคที่ตัวเองเป็น owner หรือ member

**Query**: `?status=active|pending|rejected&limit=20&offset=0`

**Response**
```json
{
  "data": [
    {
      "id": "<uuid>",
      "project_key": "my-project",
      "name": "My Project",
      "description": "...",
      "status": "active",
      "created_by": "<uuid>",
      "created_at": "...",
      "updated_at": "..."
    }
  ],
  "total": 3
}
```

---

### `POST /v1/projects`
สร้างโปรเจคใหม่ `project_key` ต้อง unique ทั้งระบบ และเป็น URL-safe

**Body**
```json
{ "project_key": "ocr-model", "name": "OCR Model", "description": "..." }
```

> คืน **409 Conflict** ถ้า project_key ซ้ำ

---

### `GET /v1/projects/{project_key}`
ดึงรายละเอียดโปรเจคชิ้นเดียว

---

### `PATCH /v1/projects/{project_key}`
แก้ชื่อ / คำอธิบาย (ส่งทั้งสองฟิลด์แม้ไม่ได้เปลี่ยน)

**Body**
```json
{ "name": "ชื่อใหม่", "description": "คำอธิบายใหม่" }
```

---

### `DELETE /v1/projects/{project_key}`
ลบโปรเจค cascade ทั้งหมด (datasets, images, annotations, labels, jobs, models, edges, process-flow) — **ไม่มี undo**

---

## Dashboard

### `GET /v1/dashboard/summary`
ตัวเลขสรุปสำหรับหน้า Dashboard

**Response**
```json
{
  "data": {
    "projects_total": 6,
    "edges_total": 12,
    "edges_online": 9,
    "edges_offline": 3
  }
}
```

---

## Datasets

### `GET /v1/projects/{project_key}/datasets`
รายการ dataset ทั้งหมดในโปรเจค พร้อมจำนวนรูป

**Response**
```json
{
  "data": [
    { "id": "...", "project_id": "...", "name": "train-set", "description": "...", "image_count": 1458, "created_at": "..." }
  ]
}
```

---

### `POST /v1/projects/{project_key}/datasets`
สร้าง dataset ใหม่ (ว่างเปล่า)

**Body**
```json
{ "name": "train-set", "description": "..." }
```

---

### `DELETE /v1/projects/{project_key}/datasets/{dataset_id}`
ลบ dataset พร้อมรูปและ annotation ทั้งหมดใน dataset นั้น — **ไม่มี undo**

---

## Labels

Label = class ที่ใช้ annotate เช่น "bolt", "scratch", "A", "B"

### `GET /v1/projects/{project_key}/labels`
ดึง label ทั้งหมดในโปรเจค

**Response**
```json
{ "data": [ { "id": "...", "project_id": "...", "name": "A", "color": "#FF0000", "created_at": "..." } ] }
```

---

### `POST /v1/projects/{project_key}/labels`
สร้าง label ใหม่

**Body**
```json
{ "name": "scratch", "color": "#FF0000" }
```

> `color` เป็น optional (hex string)

---

### `PATCH /v1/projects/{project_key}/labels/{label_id}`
แก้ชื่อ หรือสี label

**Body**
```json
{ "name": "Scratch", "color": "#FF5500" }
```

---

### `DELETE /v1/projects/{project_key}/labels/{label_id}`
ลบ label — annotation เก่าที่ใช้ label นี้ **ไม่ถูกลบ** แต่จะ orphan (ไม่มี label ชี้ไป) ต้องจัดการเองก่อนลบ

---

## Images

### `GET /v1/datasets/{dataset_id}/images`
ดึงรายการรูปใน dataset พร้อม metadata และจำนวน annotation

**Query**: `?limit=50&offset=0`

**Response**
```json
{
  "data": [
    {
      "id": "...",
      "dataset_id": "...",
      "filename": "001.jpg",
      "width": 1280,
      "height": 720,
      "size_bytes": 204800,
      "annotation_count": 9,
      "created_at": "..."
    }
  ],
  "total": 1458
}
```

---

### `GET /v1/images/{image_id}`
ดึง metadata ของรูปชิ้นเดียว (ไม่มี binary)

---

### `GET /v1/images/{image_id}/data`
**Binary stream** — ดึงตัวรูปจริง (jpeg/png)

ใช้เป็น `src` ของ `<img>` ได้ แต่ต้องแนบ Authorization header:
```js
// ต้องทำเป็น blob แล้วใช้ object URL
const res = await fetch(`${BASE}/v1/images/${id}/data`, {
  headers: { Authorization: `Bearer ${token}` }
})
const url = URL.createObjectURL(await res.blob())
```

---

### `DELETE /v1/images/{image_id}`
ลบรูป + annotations ทั้งหมดของรูปนั้น + ไฟล์ใน MinIO — **ไม่มี undo**

---

### `POST /v1/datasets/{dataset_id}/images/upload`
**multipart/form-data** — upload รูปทีละไฟล์

**Field**: `image` (file)

**Response**
```json
{ "id": "...", "dataset_id": "...", "filename": "001.jpg", "width": 640, "height": 480, ... }
```

---

### `POST /v1/datasets/{dataset_id}/images/import`
**multipart/form-data** — import zip (สูงสุด 2 GB)

**Field**: `file` (zip file)

**Auto-detect format:**
- ถ้า zip มี `data.yaml` → ถือเป็น **YOLO format** → import รูปทุก split + สร้าง labels + import annotations
- ถ้าไม่มี → import แค่รูป (ข้ามไฟล์ที่ไม่ใช่รูป)

**YOLO zip structure ที่รองรับ:**
```
data.yaml           ← nc + names (required)
images/train/*.jpg
images/valid/*.jpg
images/test/*.jpg
labels/train/*.txt  ← <class_idx> <cx> <cy> <w> <h>  (normalized 0–1)
labels/valid/*.txt
labels/test/*.txt
```

**Response**
```json
{ "imported": 1458, "skipped": 0, "annotations_created": 12472 }
```

---

## Annotations

Annotation = bbox หรือ polygon บนรูป 1 ชิ้น

**Annotation object:**
```json
{
  "id": "...",
  "image_id": "...",
  "label_id": "...",
  "label_name": "A",
  "bbox": { "x": 0.506, "y": 0.414, "w": 0.019, "h": 0.044 },
  "polygon": null,
  "source": "manual",
  "created_at": "...",
  "updated_at": "..."
}
```

> `bbox` ใช้ YOLO format: `x`, `y` คือ center (cx, cy), `w`, `h` ทุกค่า normalized 0–1  
> `source`: `"manual"` | `"import"` | `"ai_assist"`  
> `bbox` และ `polygon` ใส่ได้แค่อันเดียวต่อ annotation

---

### `GET /v1/images/{image_id}/annotations`
ดึง annotation ทั้งหมดของรูป

**Response**
```json
{ "data": [ { ...annotation }, ... ] }
```

---

### `PUT /v1/images/{image_id}/annotations`
**Replace all** — ลบของเก่าทั้งหมดแล้วแทนด้วยที่ส่งมา (atomic)
ใช้สำหรับ "Save" หลังจาก annotate เสร็จ

**Body**
```json
{
  "annotations": [
    { "label_id": "<uuid>", "bbox": { "x": 0.5, "y": 0.5, "w": 0.1, "h": 0.2 }, "source": "manual" },
    { "label_id": "<uuid>", "polygon": [{"x": 0.1, "y": 0.1}, {"x": 0.2, "y": 0.1}, {"x": 0.15, "y": 0.2}] }
  ]
}
```

---

### `PATCH /v1/annotations/{annotation_id}`
แก้ไข annotation เดี่ยว (เปลี่ยน label / ขยับ bbox)

**Body** — ส่งเฉพาะที่ต้องการเปลี่ยน
```json
{ "label_id": "<uuid>", "bbox": { "x": 0.51, "y": 0.51, "w": 0.1, "h": 0.2 } }
```

---

### `DELETE /v1/annotations/{annotation_id}`
ลบ annotation เดี่ยว

---

## Jobs

Job = งาน async ที่ส่งให้ GPU worker รัน มี 2 ประเภท: **train** และ **predict**

**Job object:**
```json
{
  "id": "...",
  "project_id": "...",
  "dataset_id": "...",
  "worker_id": "...",
  "job_type": "train_detect",
  "status": "running",
  "progress": 45,
  "progress_msg": "Epoch 45/100",
  "result": null,
  "error": null,
  "created_at": "...",
  "started_at": "...",
  "completed_at": null
}
```

**Status flow:** `queued` → `running` → `completed` | `failed`

---

### `POST /v1/projects/{project_key}/jobs`
สร้าง job ใหม่ (return ทันที ไม่รอ GPU)

**Body — Training:**
```json
{
  "job_type": "train_detect",
  "dataset_id": "<uuid>",
  "epochs": 100,
  "model_size": "n"
}
```
> `model_size`: `n` (nano) | `s` (small) | `m` (medium) | `l` (large) | `x` (xlarge)  
> Default: `epochs=100`, `model_size=n`, `job_type=train_detect`

**Body — Predict (auto-annotate dataset):**
```json
{
  "job_type": "predict",
  "dataset_id": "<uuid>",
  "model_version_id": "<uuid>",
  "confidence": 0.5
}
```
> Predict job จะ write annotations กลับเข้า dataset อัตโนมัติเมื่อเสร็จ ไม่ได้ผลิต model ใหม่

---

### `GET /v1/projects/{project_key}/jobs`
รายการ jobs ในโปรเจค เรียงจากใหม่ไปเก่า

**Query**: `?status=queued|running|completed|failed`

---

### `GET /v1/jobs/{job_id}`
ดึงสถานะ job ชิ้นเดียว (poll ตรงนี้เพื่อดู progress)

---

## Model Versions

Model Version = ไฟล์ model .pt ที่ผูกกับโปรเจค มาจาก training job หรือ import

**Model Version object:**
```json
{
  "id": "...",
  "project_id": "...",
  "job_id": "...",
  "version_num": 1,
  "name": "v1",
  "storage_key": "models/xxx.pt",
  "storage_bucket": "media-bucket",
  "metrics": { "map50": 0.92, "precision": 0.89, "recall": 0.91 },
  "is_pretrained": false,
  "created_at": "..."
}
```

---

### `GET /v1/projects/{project_key}/models`
รายการ model version ทั้งหมดในโปรเจค เรียงจากใหม่ไปเก่า

---

### `POST /v1/projects/{project_key}/models/import`
**multipart/form-data** — import ไฟล์ .pt โดยตรง (ไม่ต้อง train)

**Fields**: `model` (file, .pt), `name` (text, optional)

---

## Pretrained Models _(shared library)_

คลัง model สำเร็จรูปที่ใช้ร่วมกันทั้งระบบ (ไม่ผูกกับโปรเจค) admin เป็นคนเพิ่มเข้า

### `GET /v1/models/pretrained`
รายการ model ใน library ทั้งหมด

**Response**
```json
{
  "data": [
    {
      "id": "...",
      "name": "YOLOv8n General",
      "description": "...",
      "category": "detection",
      "labels": ["person", "car", "truck"],
      "architecture": "yolov8n",
      "map50": 0.85,
      "map5095": 0.62,
      "precision": 0.88,
      "recall": 0.82,
      "trained_on": "COCO",
      "img_size": 640,
      "is_active": true
    }
  ]
}
```

---

### `GET /v1/models/pretrained/{model_id}`
ดึง pretrained model ชิ้นเดียวโดย ID

---

### `POST /v1/models/pretrained` _(admin)_
เพิ่ม model ใหม่เข้า library (ต้อง upload .pt ขึ้น MinIO ก่อน แล้วส่ง storage_key มา)

**Body**
```json
{
  "name": "YOLOv8n COCO",
  "description": "General object detection",
  "category": "detection",
  "labels": ["person", "car"],
  "architecture": "yolov8n",
  "map50": 0.85,
  "map5095": 0.62,
  "precision": 0.88,
  "recall": 0.82,
  "trained_on": "COCO 2017",
  "img_size": 640
}
```

---

### `POST /v1/models/pretrained/{model_id}/use`
Copy pretrained model เข้าโปรเจค (metadata copy — ไม่ duplicate ไฟล์ใน MinIO)

**Body**
```json
{ "project_id": "<uuid>" }
```

**Response** — คืน ModelVersion ใหม่ที่สร้างในโปรเจค

---

## Edges

Edge device = เครื่อง Jetson / Raspberry Pi ที่ติดกล้องและเชื่อมต่อกับระบบ

**Edge object:**
```json
{
  "id": "...",
  "project_id": "...",
  "edge_key": "edge-floor-1",
  "name": "Floor 1 Camera",
  "status": "online",
  "last_heartbeat_at": "...",
  "created_at": "..."
}
```

---

### `GET /v1/projects/{project_key}/edges`
รายการ edge device ในโปรเจค พร้อม status และเวลา heartbeat ล่าสุด

---

### `POST /v1/projects/{project_key}/edges`
ลงทะเบียน edge device ใหม่จาก UI

**Body**
```json
{ "edge_key": "edge-floor-1", "name": "Floor 1 Camera", "description": "..." }
```

> Response มี `token` ใน plaintext **ครั้งเดียวเท่านั้น** — เก็บให้ดี ถ้าหายต้อง rotate

---

### `DELETE /v1/projects/{project_key}/edges/{edge_key}`
ลบ edge device (cascade ลบ camera ทั้งหมดด้วย) token หยุดทำงานทันที

---

### `POST /v1/projects/{project_key}/edges/{edge_key}/rotate-token`
ออก token ใหม่ให้ edge (ยกเลิกอันเก่าทันที) — ใช้ตอน token หลุด หรือตั้งค่า device ใหม่

> Response มี `token` ใน plaintext ครั้งเดียว

---

### `GET /v1/edges`
รายการ edge ทั้งหมด (ไม่ scope ตาม project)

**Query**: `?project_id=<uuid>&limit=50`

---

### `GET /v1/admin/edges` _(admin only)_
รายการ edge ทุกตัวในระบบ พร้อม cameras และชื่อโปรเจค (สำหรับหน้า fleet monitoring)

**Query**: `?limit=200`

---

## Process Flow

Diagram แบบ node/edge (ReactFlow) สำหรับแต่ละโปรเจค — แสดงตำแหน่ง edge device และกล้องแบบ SCADA

### `GET /v1/projects/{project_key}/process-flow`
ดึง diagram ของโปรเจค ถ้ายังไม่มีจะสร้าง empty diagram ให้อัตโนมัติ (ไม่ return 404)

**Response**
```json
{
  "data": {
    "id": "...",
    "project_id": "...",
    "graph_json": { "nodes": [], "edges": [] },
    "updated_at": "..."
  }
}
```

---

### `PUT /v1/projects/{project_key}/process-flow`
บันทึก diagram (full replace) มี **optimistic locking** — ต้องส่ง `updated_at` ที่ได้จาก GET ล่าสุด ถ้ามีคนอื่น save ก่อนจะได้ **409 Conflict**

**Body**
```json
{
  "graph_json": { "nodes": [...], "edges": [...] },
  "updated_at": "2026-07-21T10:00:00Z"
}
```

---

### `GET /v1/projects/{project_key}/process-flow/health`
Status online/offline realtime ของ edge และกล้องทุกตัวในโปรเจค (poll ทุก ~12 วินาที)
นับ "online" เมื่อ status = online **และ** heartbeat ภายใน 60 วินาที

**Response**
```json
{
  "data": {
    "edge:abc-uuid": true,
    "camera:def-uuid": false
  }
}
```

---

## Workers _(admin)_

GPU worker ที่รัน training / predict jobs

### `GET /v1/workers`
รายการ worker ทั้งหมด พร้อม status และ last heartbeat

**Worker object:**
```json
{
  "id": "...",
  "worker_key": "gpu-worker-01",
  "worker_type": "training",
  "status": "idle",
  "last_heartbeat": "...",
  "created_at": "..."
}
```

**Status:** `idle` | `busy` | `offline`

---

### `POST /v1/workers`
ลงทะเบียน worker ด้วยมือ (ปกติ worker self-register เองผ่าน SERVICE_TOKEN)

**Body**
```json
{ "worker_key": "gpu-worker-01", "worker_type": "training" }
```

---

### `DELETE /v1/workers/{worker_id}`
ลบ record ของ worker (ไม่ได้หยุด process จริง — ถ้า worker ยังรันอยู่จะ register ตัวเองใหม่)
