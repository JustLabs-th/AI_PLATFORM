# Workflow API Endpoints

Base URL (via Gateway): `https://192.168.89.15/srt-ai`

---

## Tool Registry

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/v1/workflow-tools` | — | List all tool types |
| `GET` | `/v1/workflow-tools/{tool_type}` | — | Get one tool manifest |

---

## Workflows (Draft)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/v1/projects/{project_key}/workflows` | JWT | List workflows in project |
| `POST` | `/v1/projects/{project_key}/workflows` | JWT | Create workflow |
| `GET` | `/v1/projects/{project_key}/workflows/{workflow_key}` | JWT | Get workflow + current draft |
| `PUT` | `/v1/projects/{project_key}/workflows/{workflow_key}/draft` | JWT | Save draft (optimistic lock via `updated_at`) |
| `POST` | `/v1/projects/{project_key}/workflows/{workflow_key}/validate` | JWT | Validate draft graph |

### Create Workflow — Request Body
```json
{
  "workflow_key": "defect-detection",
  "name": "Defect Detection",
  "description": "..."
}
```

### Save Draft — Request Body
```json
{
  "draft_json": { "schema_version": 1, "nodes": [], "edges": [], "runtime": {} },
  "updated_at": "2026-07-27T08:00:00Z"
}
```

---

## Versions

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/v1/projects/{project_key}/workflows/{workflow_key}/versions` | JWT | Publish new version (resolves + locks runtime automatically) |
| `GET` | `/v1/projects/{project_key}/workflows/{workflow_key}/versions` | JWT | List versions |
| `GET` | `/v1/projects/{project_key}/workflows/{workflow_key}/versions/{version_num}` | JWT | Get one version |
| `GET` | `/v1/projects/{project_key}/workflows/{workflow_key}/versions/{version_num}/runtime` | JWT | Get runtime lock for a version |

### Publish Version — Request Body
```json
{
  "change_note": "Add defect classifier node"
}
```

### Runtime Lock — Response
```json
{
  "data": {
    "python_version": "3.12",
    "packages": [
      { "name": "opencv-python-headless", "version": ">=4.8,<5", "source": "tool", "required_by": "node-camera-1" },
      { "name": "numpy", "version": "2.4.1", "source": "user" }
    ],
    "runtime_hash": "sha256:abc123..."
  }
}
```

---

## Runtime Resolution

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/v1/projects/{project_key}/workflows/{workflow_key}/resolve-runtime` | JWT | Resolve arbitrary definition JSON against tool dependencies |
| `POST` | `/v1/projects/{project_key}/workflows/{workflow_key}/packages/resolve` | JWT | Resolve current draft packages (no body needed) |

### resolve-runtime — Request Body
```json
{
  "definition_json": { "nodes": [], "edges": [], "runtime": { "packages": [] } }
}
```

### Resolve Response
```json
{
  "data": {
    "valid": true,
    "packages": [
      { "name": "numpy", "version": "2.4.1", "source": "user" }
    ],
    "conflicts": [],
    "warnings": []
  }
}
```

---

## Python Packages

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/v1/python-packages?search=numpy` | — | Search allowed package names |
| `POST` | `/v1/projects/{project_key}/workflows/{workflow_key}/packages` | JWT | Add package to draft |
| `DELETE` | `/v1/projects/{project_key}/workflows/{workflow_key}/packages/{package_name}` | JWT | Remove package from draft |
| `POST` | `/v1/projects/{project_key}/workflows/{workflow_key}/packages/resolve` | JWT | Resolve current draft packages |

### Add Package — Request Body
```json
{
  "name": "numpy",
  "version_constraint": "==2.4.1"
}
```

### Add / Remove / Resolve — Response
```json
{
  "data": [
    { "name": "numpy", "version": "==2.4.1", "source": "user" }
  ]
}
```

> **Validation rules:**
> - Package name ต้องอยู่ใน allowlist (opencv, numpy, torch, paho-mqtt, psycopg2-binary, ...)
> - Version constraint รูปแบบถูกต้อง: `==2.4.1`, `>=2.4,<3`, `~=2.4.1`
> - Tool packages (จาก nodes ที่ต่ออยู่) ห้ามลบ ตราบที่ node ยังใช้งาน

---

## Runtime Installations

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/v1/projects/{project_key}/workflow-runtimes/{runtime_id}/install` | JWT | Trigger pip-install บน edge device |
| `GET` | `/v1/runtime-installations/{installation_id}` | JWT | Poll installation status |
| `POST` | `/v1/runtime-installations/{installation_id}/retry` | JWT | Retry failed installation |

### Install — Request Body
```json
{
  "edge_id": "<uuid>"
}
```

### Installation Status — Response
```json
{
  "data": {
    "id": "<uuid>",
    "runtime_id": "<uuid>",
    "edge_id": "<uuid>",
    "status": "installing",
    "progress": 60,
    "message": "Installing numpy==2.4.1",
    "created_at": "2026-07-27T08:00:00Z",
    "updated_at": "2026-07-27T08:01:00Z"
  }
}
```

### Installation Status Flow
```
queued → resolving → downloading → installing → ready
                                                 └→ failed
```

---

## Sessions (Interactive)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/v1/projects/{project_key}/workflows/{workflow_key}/sessions` | JWT | Start interactive runtime session |
| `GET` | `/v1/workflow-sessions/{session_id}` | JWT | Get session status |
| `DELETE` | `/v1/workflow-sessions/{session_id}` | JWT | Stop session |
| `POST` | `/v1/workflow-sessions/{session_id}/execute` | JWT | Execute block or run-all |

### Execute — Request Body
```json
{
  "execution_type": "block",
  "block_id": "node-camera-1",
  "code": "print('hello')"
}
```

---

## Deployments

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/v1/projects/{project_key}/workflow-deployments` | JWT | Deploy version to edge |
| `GET` | `/v1/projects/{project_key}/workflow-deployments` | JWT | List deployments |
| `POST` | `/v1/projects/{project_key}/workflow-deployments/{deployment_id}/upgrade` | JWT | Bump `desired_revision` |
| `POST` | `/v1/projects/{project_key}/workflow-deployments/{deployment_id}/start` | JWT | Re-queue stopped deployment |
| `POST` | `/v1/projects/{project_key}/workflow-deployments/{deployment_id}/stop` | JWT | Stop deployment |
| `DELETE` | `/v1/projects/{project_key}/workflow-deployments/{deployment_id}` | JWT | Mark for removal |

### Create Deployment — Request Body
```json
{
  "workflow_version_id": "<uuid>",
  "edge_id": "<uuid>",
  "model_version_id": "<uuid>",
  "parameter_values": {},
  "secret_bindings": {}
}
```

### Deployment Status Values
| Status | Description |
|--------|-------------|
| `pending` | รอ edge รับงาน |
| `deploying` | กำลัง deploy |
| `building_runtime` | edge กำลัง build Python env |
| `downloading` | edge กำลัง download |
| `installing` | edge กำลัง pip install |
| `starting` | กำลัง start process |
| `running` | รันอยู่ปกติ |
| `stopped` | หยุดชั่วคราว |
| `failed` | error |
| `offline` | edge ออฟไลน์ |
| `remove_pending` | รอลบออกจาก edge |
| `removed` | ลบแล้ว |

---

## Internal — Edge Device

> Auth: Bearer token ของ edge device (per-device, ไม่ใช่ JWT ของ user)

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/v1/internal/deployments/{deployment_id}/status` | รายงาน deployment install progress |
| `GET` | `/v1/internal/edges/{edge_id}/runtime-installations/next` | Claim งาน install ถัดไป (atomic) |
| `POST` | `/v1/internal/runtime-installations/{id}/progress` | รายงาน progress ระหว่างติดตั้ง |
| `POST` | `/v1/internal/runtime-installations/{id}/complete` | แจ้งติดตั้งสำเร็จ |
| `POST` | `/v1/internal/runtime-installations/{id}/failed` | แจ้งติดตั้งล้มเหลว |

### GET next installation — Response
```json
{
  "installation": {
    "id": "<uuid>",
    "runtime_id": "<uuid>",
    "edge_id": "<uuid>",
    "status": "resolving",
    "progress": 0
  },
  "runtime": {
    "id": "<uuid>",
    "runtime_hash": "sha256:abc123...",
    "python_version": "3.12",
    "platform": "linux/amd64",
    "lock_json": { "python_version": "3.12", "packages": [], "runtime_hash": "sha256:abc123..." }
  }
}
```

> ถ้าไม่มีงานในคิว: `{ "installation": null }`

### POST progress — Request Body
```json
{
  "status": "installing",
  "progress": 60,
  "message": "Installing numpy==2.4.1"
}
```

### POST failed — Request Body
```json
{
  "error": "pip install failed: could not find a version that satisfies the requirement numpy==99.0"
}
```

### POST deployment status — Request Body
```json
{
  "status": "installing",
  "progress": 50,
  "message": "Installing packages...",
  "error": ""
}
```
