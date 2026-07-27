# setup.md — GPU Worker (Ubuntu 24.04 + RTX 5090) + NVIDIA Container Toolkit

เอกสารนี้ใช้สำหรับตั้งค่าเครื่อง Worker ให้รัน Docker แบบใช้ GPU ได้ (`--gpus all`)  
ทดสอบแล้วกับ **Ubuntu 24.04** และ **NVIDIA GeForce RTX 5090** (Driver 590)

---

## 0) Prerequisites

- Ubuntu 24.04
- Internet
- Docker Engine + Docker Compose v2
- NVIDIA Driver (แนะนำให้ใหม่พอสำหรับ RTX 5090)

---

## 1) Install Docker (ถ้ายังไม่มี)

> ถ้ามี Docker อยู่แล้ว ข้ามได้

```bash
sudo apt update
sudo apt install -y ca-certificates curl gnupg
sudo install -m 0755 -d /etc/apt/keyrings

curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin


ให้ user ใช้ docker ได้โดยไม่ต้อง sudo:

sudo usermod -aG docker $USER
newgrp docker


เช็ค:

docker version
docker compose version

2) Install NVIDIA Driver (จำเป็นก่อนใช้ GPU ใน Docker)

เช็คว่ามี driver แล้วหรือยัง:

nvidia-smi


ถ้าไม่มี ให้ติดตั้งแบบแนะนำของ Ubuntu:

sudo apt update
sudo ubuntu-drivers install
sudo reboot


กลับมาเช็คอีกครั้ง:

nvidia-smi


ตัวอย่าง output ที่ “ถูกต้อง” จะเห็น GPU โผล่ เช่น RTX 5090

3) Install NVIDIA Container Toolkit
3.1 Add NVIDIA Repository (Ubuntu)
curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey | sudo gpg --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg

curl -s -L https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list | \
sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' | \
sudo tee /etc/apt/sources.list.d/nvidia-container-toolkit.list

3.2 Install Toolkit
sudo apt update
sudo apt install -y nvidia-container-toolkit

3.3 Configure Docker Runtime + Restart Docker
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker

4) Test GPU in Docker (สำคัญมาก)

รัน:

docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi


ถ้าขึ้นตาราง GPU = ผ่าน ✅

5) Example: docker compose ใช้ GPU

ใน docker-compose.yml (Compose v2) ใส่ให้ service ที่ต้องใช้ GPU แบบนี้:

services:
  worker:
    image: your-image
    deploy:
      resources:
        reservations:
          devices:
            - capabilities: [gpu]


หมายเหตุ: deploy: เป็น syntax เดิมของ swarm แต่ใน Compose v2 รุ่นใหม่ ๆ มักรองรับ devices: [gpu] ได้ในหลายเคส
ถ้าพบว่าไม่จอง GPU ให้ใช้ docker run --gpus all ... หรือปรับวิธีตามโปรเจค

6) Optional Tests (PyTorch)
6.1 ทดสอบว่า PyTorch เห็น GPU
docker run --rm --gpus all pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime \
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"


ควรได้:

True

ชื่อ GPU เช่น NVIDIA GeForce RTX 5090

7) Troubleshooting
A) Docker error: nvml error: driver not loaded

สาเหตุ: Host ยังไม่มี driver หรือ driver ยังไม่โหลด
แก้:

เช็ค nvidia-smi บน host ต้องผ่าน

รีสตาร์ท docker:

sudo systemctl restart docker

B) nvidia-smi ไม่เจอคำสั่ง

ติดตั้ง driver ผ่าน:

sudo ubuntu-drivers install
sudo reboot

C) Kernel/Driver mismatch (บางทีเจอกับ GPU รุ่นใหม่)

ลง HWE kernel:

sudo apt install -y linux-generic-hwe-24.04 linux-headers-generic-hwe-24.04
sudo reboot

D) เช็คว่า toolkit ลงจริงไหม
nvidia-ctk --version
dpkg -l | grep nvidia-container-toolkit
cat /etc/docker/daemon.json || true

8) Verified Working Output (Reference)

ตัวอย่างที่ผ่านแล้ว:

Host: nvidia-smi แสดง RTX 5090

Docker: docker run --gpus all ... nvidia-smi แสดง RTX 5090 เหมือนกัน