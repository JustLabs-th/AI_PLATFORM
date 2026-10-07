# Host resource metrics plan (Edge GPU, live refresh, Server nodes)

How the Monitoring "Big Picture" gets complete, current host numbers: GPU on Edges, numbers that
refresh while the page is open, and CPU/RAM for the platform servers. The workspace `plan.md`
tracks this item and points here.

- Status: Phase C delivered for Proxmox VMs (2026-10-07); Phases A and B planned; bare-metal workers planned
- Date: 2026-10-07
- Requested: "เอาข้อมูล CPU GPU RAM AND OTHER มาแสดงที่ node edge ด้วยสิ หรือของ server ด้วยก็ดี",
  then "เขียนเป็นแผนไว้ก่อน".

## Where things stand (2026-10-07)

- **Delivered:** an online, mapped Edge node shows CPU, RAM, disk, temperature and uptime from
  the heartbeat `resources` block (frontend `1.0.18-edge-resources`, not yet deployed). It shows GPU
  when the heartbeat carries `gpu_percent`.
- **GPU never arrives.** No production heartbeat has `gpu_percent` (read-only DB check). Two causes
  in `edge-agent/edge_health.go`:
  1. It only reads `/sys/devices/gpu.0/load`. On `edge-8gb-tl5` (192.168.98.245, L4T R36.4.4 /
     JetPack 6) that path does not exist. The load is at `/sys/devices/platform/gpu.0/load`
     (same value at `/sys/devices/platform/17000000.gpu/load` and under `bus@0/`). It read `976`
     (= 97.6 %) at check time. This was checked on the device, read-only.
  2. `GPUPercent float64 \`json:"gpu_percent,omitempty"\`` drops a real 0 %, so "idle GPU" and "no
     GPU reading" look the same.
- **x86 Edges with an NVIDIA card** (the Edge named `edge`) have no GPU reading code at all.
  `nvidia-smi` gives one.
- **Numbers are a snapshot.** The Monitoring page loads `/admin/edges` once, on page load.
- **Server nodes have no data source.** "Server" nodes in the diagram are drawings. Nothing reports
  host stats for 192.168.100.x.

## Phase A — Edge GPU (edge-agent only)

The heartbeat `resources` field is `json.RawMessage` on ai-service, so new fields pass through
with no server change. `EventEnvelope v1` is not touched.

1. **Jetson GPU load:** try sysfs paths in order and use the first readable one:
   `/sys/devices/platform/gpu.0/load`, `/sys/devices/platform/17000000.gpu/load`,
   `/sys/devices/gpu.0/load` (older JetPack). Value is per-mille: divide by 10.
2. **dGPU (x86 + NVIDIA):** if no sysfs path is found, run
   `nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits`
   with a 2 s timeout. Cache the result for one heartbeat interval. Never block the heartbeat on it.
   Use the first GPU, and add `gpu_count` if there is more than one.
3. **Report 0 as 0:** change the field to `*float64` with `omitempty`. It is nil when no reading
   exists and set (including 0) when one does.
4. **GPU memory (dGPU only):** `gpu_mem_used_bytes`, `gpu_mem_total_bytes`. Jetson GPU memory is the
   shared RAM already shown, so it is not repeated.
5. **Frontend:** already renders `gpu_percent`. Add a "GPU mem" bar when the two memory fields
   exist (small change in `lib/edgeResources.ts` + `EdgeResourceStats`).

**Verification (rule.md: on the real device):**
- Unit test: the sysfs reader returns the first readable path and divides by 10. A missing path gives
  nil. A test with the path list reversed to the old-only order must fail on the R36 fixture.
- Unit test: `nvidia-smi` parsing, including empty output, a non-zero exit, and a timeout.
- On `edge-8gb-tl5`: install the build. The heartbeat in the DB carries `gpu_percent`, and it
  matches `tegrastats` GR3D_FREQ within a few % while a deployment runs. It is `0` (present, not
  missing) with no deployment.
- On the x86 `edge`: the value matches `nvidia-smi` on the host.
- Version bump `edge_agent` + `platform_version` (Jetson cross-build; `var version` is injected).

## Phase B — live refresh on the Monitoring page (frontend only)

- In Monitor mode, re-fetch `/admin/edges` every 30 s (the heartbeat interval), and on tab focus.
  Keep the last data on screen during a fetch and show "updated Ns ago". Stop polling when the page
  is hidden.
- Edit mode keeps the single load, so a refresh never fights an in-progress layout edit.
- Verification: Playwright with a mocked endpoint whose values change between calls. The node text
  updates without a reload, and polling stops while `document.hidden`.

## Phase C — Server nodes (needs a decision first)

The platform hosts (100.4 DB, 100.5 ai-service, 100.6 frontend, 100.9 gateway, 100.24 registry,
workers) report nothing today. Options:

| Option | What runs on each server | Backend work | Notes |
|--------|--------------------------|--------------|-------|
| **C1. node_exporter + ai-service proxy** | `prometheus/node-exporter` container (read-only host mounts), port reachable only from 100.5 | Admin-only `GET /admin/hosts/metrics`: ai-service scrapes an **admin-configured allowlist** of host:port, parses CPU/RAM/disk/load/uptime, caches 15 s | Standard, no custom agent. Add `nvidia-smi`/DCGM exporter on GPU workers later |
| **C2. Small host agent → heartbeat** | A tiny Go binary (or edge-agent in a "host" mode) posting `resources` like an Edge | New host registry table + token, like Edges | More code to own; reuses the Edge heartbeat shape |
| **C3. Existing Prometheus/Grafana** | Whatever already scrapes these hosts, if anything | ai-service queries Prometheus HTTP API | Only if such a stack exists — check before choosing |

**Recommendation: C1.** It is the least new code, uses a standard exporter, and keeps the browser
behind ai-service (CLAUDE.md: browser → ai-service only; no direct calls to hosts).

Then:
- **Diagram:** a Server node gets a "Map host" select (from `/admin/hosts`), and shows the same
  stats component as the Edge node.
- **Security:** the allowlist is admin-managed and stored server-side. ai-service never fetches a
  browser-supplied URL (SSRF). Exporter ports are firewalled to 100.5. The responses carry no
  hostnames/IPs beyond what the admin configured.

**Open questions for the user (C):**
1. Is there already a Prometheus/Grafana or similar on these hosts? (Decides C1 vs C3.)
2. Which hosts should appear — all 100.x VMs, or only the AI ones (100.5, 100.25/26 workers)?
3. Is installing a `node-exporter` container on each VM acceptable operationally?

## Order

1. Phase A (fixes the visible gap; edge-agent only, verified on .245 and the x86 Edge).
2. Phase B (small, frontend only).
3. Phase C after the questions above are answered.

## Phase C — what was built (2026-10-07, supersedes the options table above)

The user chose **Proxmox** ("proxmax"). Nothing is installed on the VMs except the QEMU guest agent.

- **Source:** Proxmox VE 9.1.1 on `jm-server` (192.168.100.8). A read-only API token
  `monitor@pve!tianyan` with role `PVEAuditor` is in `~/.env` on 100.5 (`PROXMOX_API_URL`,
  `PROXMOX_TOKEN_ID`, `PROXMOX_TOKEN_SECRET`). `PROXMOX_TLS_FINGERPRINT` pins Proxmox's self-signed
  certificate (SHA-256 `78:9D:CE:...:07:29`, expires 2028-02-29). Without the pin the client uses
  normal CA checks, which a self-signed certificate fails. TLS verification is never turned off.
- **Guest agent:** `qemu-guest-agent` is installed and active on VMs 100.4/.5/.6/.7/.9/.11/.13/.24.
  It was installed offline: the VMs have no internet access. The packages were downloaded on the
  dev machine and their SHA-256 checked against each target's apt index. 100.14 (`jm-lot`, VM 108)
  is not done yet (its host key is unverified), so its disk reads n/a.
- **ai-service:** `GET /v1/admin/hosts`, system admins only. `pkg/proxmox` is a read-only client
  with the TLS pin, and its errors never carry the token. `repository.HostRepository` is backed by
  `proxmox_hosts.go`. `cluster/resources` gives the hypervisor node and the non-template VMs. A
  VM's `maxdisk` is the image size, not usage, so it is never reported as disk. VM disk comes from
  the guest agent `get-fsinfo`: the `/` filesystem, else the largest one. The usecase
  (`usecase/hostmetrics`) caches for 15 s, asks guest agents 4 at a time with a 1.5 s timeout each,
  and a failing agent leaves only that VM's disk empty. The status codes are 503 when not
  configured and 502 when the source fails (the detail is logged, not returned).
- **Frontend:** the Properties panel of any non-Edge/Camera asset has a "Map host (Proxmox)"
  select. The mapping is stored as `hostKey`: `vm:<vmid>` (VMs share hostnames, e.g. two
  `jm-frontend`) or `node:<name>`. The node shows status plus CPU/RAM/disk bars and uptime with the
  same component as Edge nodes. A node shows "no metrics" when the source is unconfigured or
  unreachable, and "not found" when the VM is gone.
- **RAM caveat:** Proxmox's VM `mem` includes the guest page cache, so RAM reads high. For example,
  jm-core-01 shows 15.3/16.0 GB.
- **Still open:** bare-metal workers 100.25/100.26 are not in Proxmox. They need node-exporter (plus
  `nvidia-smi` for GPU), installed offline. Phases A and B are unchanged.
