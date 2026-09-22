# 1. ใช้ Ultralytics เป็น Base (มันมาพร้อม CUDA 12.x และ PyTorch ล่าสุดอยู่แล้ว)
ARG BASE_IMAGE=ultralytics/ultralytics@sha256:cd267498550657cc88c389b14024556bd0db9800044e1f72e0715e2cbb290373
FROM ${BASE_IMAGE}

WORKDIR /app

# ติดตั้งเฉพาะ Requirements เพิ่มเติม (ถ้ามี package จริง)
COPY requirements.txt .
RUN grep -vE '^\s*(#|$)' requirements.txt | grep -q . && \
    python -m pip install --no-cache-dir -r requirements.txt || \
    echo "No additional packages to install"

# Copy code
COPY main.py ./
COPY worker/ ./worker/

# The pinned Ultralytics base image includes its release-matched nano checkpoint
# at /ultralytics/yolo26n.pt. Training resolves this architecture from the worker
# package directory, so copy it there to avoid a runtime GitHub download.
RUN test -s /ultralytics/yolo26n.pt && \
    install -D -m 0644 /ultralytics/yolo26n.pt ./worker/jobs/models/yolo26n.pt

RUN groupadd --gid 10001 worker && \
    useradd --uid 10001 --gid worker --groups video --no-create-home --shell /usr/sbin/nologin worker && \
    mkdir -p /work /artifacts && \
    chown -R worker:worker /app /work /artifacts

# Inject version last — changing APP_VERSION only invalidates this layer
ARG APP_VERSION=dev
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    YOLO_CONFIG_DIR=/tmp \
    APP_VERSION=${APP_VERSION}

USER 10001:10001

# ใช้ -u เพื่อให้ Log แสดงผลแบบ Real-time
CMD ["python", "-u", "main.py"]
