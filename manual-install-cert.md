# Manual Certificate Installation

Current domains and rollout status: [shared service migration](deploy/SERVICE_DOMAIN_MIGRATION.md).
New domain: `https://tianyan.ai` (old `ai.dxfa.srt` URL retained). Clients that already trust the
Root CA do not reinstall it; configure internal DNS/hosts only. See
[TIANYAN domain rollout](deploy/TIANYAN_DOMAIN_ALIAS.md) and
[Windows hosts helper](deploy/set-tianyan-hosts.ps1).

Shared certificate folder: `E:\Projects\cert` ([README](../cert/README.md)).
The shared installer is `E:\Projects\cert\install-cert.ps1`; the installer in this repo
uses the shared Root CA first and falls back to the original administrator PKI folder.
Private keys remain in the administrator PKI folder.


คู่มือนี้ใช้สำหรับทำให้ Client, Worker และ Edge เชื่อถือ HTTPS ภายในของ AI Platform

## Domains และ IP

| Domain | IP | Service |
|---|---:|---|
| `tianyan.ai` | `192.168.100.9` | AI Platform / API Gateway |
| `git.digitaltransformation-fa.srt` | `192.168.100.7` | Gitea |
| `registry.digitaltransformation-fa.srt` | `192.168.100.24` | Docker Registry |
| `iam.dxfa.srt` | `192.168.100.9` | Factory IAM (via the gateway) |
| `backend.digitaltransformation-fa.srt` | `192.168.100.9` | Gateway HTTPS forwarding to Threadline on `.11:7310` |

ไฟล์ที่แจกให้เครื่องผู้ใช้มีเพียงไฟล์เดียว:

```text
srt-platform-root-ca.crt
```

ไฟล์ต้นฉบับบนเครื่องผู้ดูแลระบบ:

```text
E:\Projects\cert\srt-platform-root-ca.crt
```

> ห้ามแจกหรือคัดลอกไฟล์ `.key` ทุกกรณี เพราะเป็น private key ของระบบ

## ติดตั้งด้วย Script

รันจาก project root บนเครื่องผู้ดูแลระบบ:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\install-cert.ps1
```

Script จะถาม Target IP, ประเภทเครื่อง และ SSH username หรือระบุค่าผ่าน parameter ได้:

```powershell
# Windows เครื่องปัจจุบัน (ต้องเปิด PowerShell แบบ Administrator)
.\deploy\install-cert.ps1 -Type client -TargetIp localhost

# Windows client ระยะไกลที่เปิด OpenSSH Server และบัญชีมีสิทธิ์ Administrator
.\deploy\install-cert.ps1 -Type client -TargetIp 192.168.100.50 -Username jmadmin

# Jetson / Edge
.\deploy\install-cert.ps1 -Type edge -TargetIp 192.168.55.1 -Username edge

# Linux AI Worker
.\deploy\install-cert.ps1 -Type worker -TargetIp 192.168.100.25 -Username worker
```

ประเภท `edge` จะติดตั้ง CA, ตรวจ DNS และ restart `edge-agent` ส่วน `worker` จะเพิ่ม Docker Registry trust, restart Docker และทดสอบ pull image ด้วย

## 1. ตรวจ DNS ก่อนติดตั้ง Certificate

DNS ส่วนกลางควรมี A records ตามตารางด้านบน หากยังไม่มี DNS สามารถใช้ hosts file ชั่วคราวได้

### Windows

เปิด PowerShell แบบ **Run as Administrator**:

```powershell
Add-Content "$env:SystemRoot\System32\drivers\etc\hosts" @"
192.168.100.9  tianyan.ai
192.168.100.7  git.digitaltransformation-fa.srt
192.168.100.24 registry.digitaltransformation-fa.srt
"@

ipconfig /flushdns
```

ตรวจสอบ:

```powershell
Resolve-DnsName tianyan.ai
Resolve-DnsName git.digitaltransformation-fa.srt
Resolve-DnsName registry.digitaltransformation-fa.srt
```

### Ubuntu / Worker / Jetson

หากยังไม่มี DNS ส่วนกลาง:

```bash
sudo tee -a /etc/hosts >/dev/null <<'EOF'
192.168.100.9  tianyan.ai
192.168.100.7  git.digitaltransformation-fa.srt
192.168.100.24 registry.digitaltransformation-fa.srt
EOF
```

ตรวจสอบ:

```bash
getent hosts tianyan.ai
getent hosts git.digitaltransformation-fa.srt
getent hosts registry.digitaltransformation-fa.srt
```

เมื่อ DNS ส่วนกลางพร้อมแล้ว ให้ลบบรรทัดชั่วคราวออกจาก hosts file เพื่อป้องกัน IP ค้างในอนาคต

## 2. ติดตั้งบน Windows Client

คัดลอก `srt-platform-root-ca.crt` ลงเครื่อง แล้วเปิด PowerShell แบบ **Run as Administrator**:

```powershell
certutil.exe -addstore -f Root .\srt-platform-root-ca.crt
```

ปิด Browser ทุกหน้าต่างแล้วเปิดใหม่ จากนั้นทดสอบ:

```text
https://tianyan.ai/
https://git.digitaltransformation-fa.srt/
https://registry.digitaltransformation-fa.srt/v2/
```

ตรวจสอบว่า Root CA ถูกติดตั้งแล้ว:

```powershell
certutil.exe -store Root "SRT AI Platform Root CA"
```

### Firefox

Firefox รุ่นที่ตั้งค่าให้ใช้ certificate store ของระบบจะใช้งานได้ทันที หากยังแจ้งเตือน:

1. เปิด `about:config`
2. ตั้ง `security.enterprise_roots.enabled` เป็น `true`
3. ปิดและเปิด Firefox ใหม่

## 3. ติดตั้งบน Ubuntu / Worker / Jetson

```bash
sudo install -m 0644 srt-platform-root-ca.crt \
  /usr/local/share/ca-certificates/srt-platform-root-ca.crt
sudo update-ca-certificates
```

ตรวจสอบ HTTPS:

```bash
curl --fail https://tianyan.ai/api/ai/health
curl --fail https://git.digitaltransformation-fa.srt/
curl --fail https://registry.digitaltransformation-fa.srt/v2/
```

หาก Edge Agent หรือ Worker เปิดอยู่ ให้ restart หลังติดตั้ง CA:

```bash
sudo systemctl restart edge-agent
```

สำหรับ Worker ที่รันด้วย Docker:

```bash
docker compose restart
```

## 4. เพิ่ม Certificate ให้ Docker Registry

ทำบนทุกเครื่องที่ต้อง `docker pull` หรือ `docker push`:

```bash
sudo mkdir -p /etc/docker/certs.d/registry.digitaltransformation-fa.srt
sudo install -m 0644 srt-platform-root-ca.crt \
  /etc/docker/certs.d/registry.digitaltransformation-fa.srt/ca.crt
sudo systemctl restart docker
```

ทดสอบ:

```bash
docker pull registry.digitaltransformation-fa.srt/nginx:alpine
```

ไม่ควรเพิ่ม `registry.digitaltransformation-fa.srt` ใน `insecure-registries` เพราะ Registry รองรับ HTTPS แล้ว

## 5. ตรวจสอบ Certificate ที่ Server ส่งมา

```bash
openssl s_client \
  -connect tianyan.ai:443 \
  -servername tianyan.ai \
  -CAfile srt-platform-root-ca.crt </dev/null
```

ผลลัพธ์ที่ถูกต้องต้องมี:

```text
Verify return code: 0 (ok)
```

## 6. ถอน Root CA

### Windows

เปิด PowerShell แบบ **Run as Administrator**:

```powershell
certutil.exe -delstore Root "SRT AI Platform Root CA"
```

### Ubuntu / Worker / Jetson

```bash
sudo rm -f /usr/local/share/ca-certificates/srt-platform-root-ca.crt
sudo rm -rf /etc/docker/certs.d/registry.digitaltransformation-fa.srt
sudo update-ca-certificates --fresh
sudo systemctl restart docker
```

## Troubleshooting

### Domain ยังชี้ IP เก่า

ตรวจสอบ:

```powershell
Resolve-DnsName tianyan.ai
```

ค่าที่ถูกต้องคือ `192.168.100.9` หากยังเป็น `192.168.89.15` ให้แก้ DNS/hosts แล้วรัน:

```powershell
ipconfig /flushdns
```

### Browser ยังขึ้น Not Secure

- ตรวจว่า certificate อยู่ใน **Trusted Root Certification Authorities** ไม่ใช่ Personal
- ปิด Browser ทุกหน้าต่างแล้วเปิดใหม่
- ตรวจวันที่และเวลาของเครื่อง
- ตรวจว่าเข้าผ่าน domain ไม่ใช่ IP ที่ certificate ไม่ได้รองรับ

### Docker แจ้ง `x509: certificate signed by unknown authority`

- ตรวจไฟล์ `/etc/docker/certs.d/registry.digitaltransformation-fa.srt/ca.crt`
- ตรวจว่าไฟล์เป็น Root CA ไม่ใช่ server certificate
- restart Docker แล้วทดสอบ pull ใหม่

### Docker แจ้ง `server gave HTTP response to HTTPS client`

ตรวจว่าใช้ชื่อและพอร์ตที่ถูกต้อง:

```text
registry.digitaltransformation-fa.srt/image-name:tag
```

ไม่ใช้ `http://`, `:5000` หรือ Registry IP เก่า
