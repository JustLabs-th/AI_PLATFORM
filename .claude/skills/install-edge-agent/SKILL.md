---
name: install-edge-agent
description: Install or upgrade the Edge Agent on a Jetson (JetPack 6.1/6.2, aarch64) using deploy/install-jetson-edge.ps1. Use when the user asks to install, deploy, upgrade, or re-run the Edge Agent on a device, or to register an Edge with the platform.
---

# Install Edge Agent on a Jetson

Offline installer: the Jetson needs no internet. `deploy/install-jetson-edge.ps1` builds a ~1.3 GB
bundle, uploads it over SSH, and runs `deploy/install-jetson-edge-remote.sh` as root.

## Prerequisites (check before running)

1. Target: aarch64, JetPack 6.1 or 6.2 (L4T 36.4.x), Python 3.10. The remote script aborts otherwise.
2. SSH works from this machine as the `edge` user (default) with keys; sudo may ask for the Edge password,
   so run the script in an interactive terminal (suggest the user type `! <command>`).
3. Version = `edge_agent` in `platform-version.yaml`. The binary must exist at
   `artifacts/edge-agent-linux-arm64-<version>`. If missing, build it first:
   `cd edge-agent && GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -o ../artifacts/edge-agent-linux-arm64-<version> .`
   (follow `edge-agent/CLAUDE.md` for the exact flags and run `go vet` / `go test ./...` first).
4. Other required artifacts under `artifacts/` (the script throws `Missing required artifact: ...` if absent):
   `jetson-stats`, `edge-engine-builder-jp62.tar.gz`, `jetson-edge-debs`, `deepstream-python-wheels`,
   `jetson-edge-runtime-debs`, plus `jetson-vnc-debs` unless `-SkipVnc`. Also
   `edge-agent/sdk/deepstream-7.1_7.1.0-1_arm64.deb` and the `edge-agent/deepstream-runtime` source.
5. Root CA `cert/srt-platform-root-ca.crt` (or `%USERPROFILE%\.srt-platform-pki\`) is bundled if found;
   `deploy/cert/dxfa-hosts.sh` writes the internal `*.dxfa.srt` hosts entries. Without them the Edge cannot
   resolve the AI backend and never heartbeats.

## Run

```powershell
.\deploy\install-jetson-edge.ps1 -IpAddress <jetson-ip> [-SshUser edge] [-SkipVnc] [-ReuseUploadedBundle]
```

- Omit `-IpAddress` to be prompted (default `192.168.55.1`, the Jetson USB address).
- `-ReuseUploadedBundle` skips the rebuild/upload when `/tmp/jetson-edge-install-bundle.tar.gz` is already on the
  device and only re-sends the small dependency patch.
- VNC (port 5901 + GDM auto-login) is installed unless `-SkipVnc`.

What the remote installer does: verifies `SHA256SUMS`, installs the Root CA and hosts entries, installs
DeepStream 7.1, jtop, the native ingest runtime and TensorRT engine builder, installs
`/usr/local/bin/edge-agent` (previous binary kept as `edge-agent.previous.<timestamp>`), creates
`/etc/edge-agent/edge-agent.env` only if it does not exist, enables `edge-agent.service`, then health-checks
`http://127.0.0.1:9090/api/status`.

## Registration with the platform

The installer writes only local settings to `/etc/edge-agent/edge-agent.env` (local UI login, port 9090,
runtime fingerprint). It does **not** set `SERVER_URL`, `EDGE_KEY`, or `REGISTRATION_SECRET`. The agent
registers itself (`/v1/edge/register`) when `EDGE_KEY` and `REGISTRATION_SECRET` are present and no token
exists. `PROJECT_KEY` is optional: an Edge may exist in the central Edge Registry with no project, and an admin
assigns it to at most one project later.

- Never print, log, or commit `REGISTRATION_SECRET`, the per-device token, or the local UI password.
- To add these values on the device, edit `/etc/edge-agent/edge-agent.env` (mode 0600) and
  `sudo systemctl restart edge-agent`. Ask the user for the values; do not guess them.
- An existing env file is never overwritten, so upgrades preserve configuration.

## Verify

```powershell
ssh edge@<ip> "systemctl is-active edge-agent jtop; journalctl -u edge-agent -n 30 --no-pager"
```

Then confirm the Edge appears (and heartbeats) in the Monitoring / Edge Registry page. Local UI:
`http://<ip>:9090` (user `edge`; initial password in `/var/lib/edge-agent/initial-web-password`, shown once at the end
of the install output; do not paste it into chat or files).

## Freshly-flashed machines + asset inventory (standard flow)

All Edges arrive as freshly-flashed Jetson images. Expect a changed SSH host key: run
`ssh-keygen -R <ip>` only after the user confirms the flash (do not accept silently).

### Step 0 — make sure the `edge` user exists (before the installer)

The installer does **not** create users; it assumes `-SshUser edge` (default) and uses `$SUDO_USER` (falls back to
`edge`) for VNC/GDM auto-login. Check which user the session logs in as:

```powershell
ssh <user>@<ip> "whoami; id edge 2>&1"
```

- If the login user is `edge`, continue.
- If it is anything else (image default such as `nvidia`/`jetson`), create `edge` with sudo rights, then run the
  installer with `-SshUser edge`. Take the new password from the `EDGE_USER_PASSWORD` environment variable and
  send it on **stdin**, never on the command line (it would land in `ps` and shell history). `sudo -S` consumes
  the first stdin line (the login user's own sudo password, ask the user for it; skip that line if sudo is
  passwordless) and `chpasswd` reads the rest:

  ```powershell
  "<login-user sudo password>`nedge:$env:EDGE_USER_PASSWORD" | ssh <user>@<ip> "sudo -S sh -c 'useradd -m -s /bin/bash -G sudo,video edge && chpasswd'"
  ```

  If `edge` already exists, skip `useradd` and only fix membership (`sudo usermod -aG sudo,video edge`); reset
  the password only if the user asks. This sequence has not been run against a device yet; verify with
  `ssh edge@<ip> whoami` and fall back to an interactive `ssh -t ... "sudo passwd edge"` if it misbehaves.
- If `EDGE_USER_PASSWORD` is not set, ask the user for the password. Do not write it into this file, the repo,
  `plan.md`, or chat output (this skill is tracked in git).
- Confirm key-based SSH as `edge` works afterwards (`ssh edge@<ip> whoami`), copying the public key if needed.

### Step 1 — install

Run the installer as above. Afterwards, `edge-agent` and `jtop` must be active.

### Steps 2–3 are built into the installer

At the end of a successful run, `install-jetson-edge.ps1` itself reads the hardware info over SSH, calls
`edge_inventory.py add` (status `pending`), then prompts `Asset no.` and calls `set-asset` (status `done`).
Enter on the prompt skips it, and the script prints the `set-asset` command to run later. A duplicate asset number
is rejected and re-prompted. An inventory failure never fails the install; it prints the manual steps. Pass
`-SkipInventory` to turn the whole block off. The prompt needs a real terminal (the `!` prefix has none), so ask the
user to run the installer in their own PowerShell window. When you drive the manual steps below yourself, follow
them as written.

### Step 2 (manual) — collect hardware info and record it

One SSH call (read-only) as `edge`:

```powershell
ssh edge@<ip> "hostname; tr -d '\0' </proc/device-tree/model; echo; tr -d '\0' </proc/device-tree/compatible | tr ',' '\n' | grep -m1 p3767; cat /sys/class/net/eth0/address; awk '/MemTotal/{printf \"%.0fGB\n\", $2/1048576}' /proc/meminfo; nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null; head -n1 /etc/nv_tegra_release"
```

- `model` = device-tree model; `module` = the `p3767-xxxx`/`p3768`-style board string; `ram` = MemTotal rounded
  (e.g. `8GB`, shown as total *usable* RAM, so it may read 7GB for an 8 GB module); `mac` = the primary NIC (check
  `ip -br link` if `eth0` does not exist); `gpu` = `nvidia-smi` name if present, else the SoC GPU (e.g.
  "Orin (nvgpu)"). `nvidia-smi` is usually absent on Jetson, so the GPU value is best effort.
- Show the collected values to the user and let them correct anything before writing.
- `agent_version` = `edge_agent` in `platform-version.yaml` (the version just installed).

```powershell
python deploy\edge_inventory.py add --ip <ip> --hostname <host> --model "<model>" --mac <MAC> --ram <8GB> `
    --gpu "<GPU>" --module "<module>" --agent-version <x.y.z>
```

`add` sets `status=pending`; running it again for the same MAC updates that row instead of duplicating it.

### Step 3 (manual) — ask for the asset number (always do this last)

Ask the user: "Asset no. ของเครื่องนี้คืออะไร?" and wait for the answer. Do not invent or guess one. Then close
the job (sets `status=done`; `asset_no` is UNIQUE, so a duplicate is rejected):

```powershell
python deploy\edge_inventory.py set-asset <id> <asset_no>
python deploy\edge_inventory.py show <id>
```

`deploy/edge-inventory.db` holds MAC addresses and IPs; it is not git-ignored, so do not `git add` it without
the user's say-so.

## After installing

- Version bump rules and `plan.md` updates apply to any code change (see CLAUDE.md); an install alone needs neither.
- Report failures with the failing step name from the `==>` output. Typical causes: an APT lock held
  (the script waits 30 s), a `SHA256SUMS` mismatch from a partial upload (rerun without `-ReuseUploadedBundle`),
  or unsupported JetPack.
- Reconnect SSH after install before using `jtop` (group membership change).
