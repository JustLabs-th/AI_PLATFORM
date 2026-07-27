# 1. ใช้ Ultralytics เป็น Base (มันมาพร้อม CUDA 12.x และ PyTorch ล่าสุดอยู่แล้ว)
ARG BASE_IMAGE=ultralytics/ultralytics:latest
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

RUN mkdir -p /work /artifacts

# Inject version last — changing APP_VERSION only invalidates this layer
ARG APP_VERSION=dev
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    APP_VERSION=${APP_VERSION}

# ใช้ -u เพื่อให้ Log แสดงผลแบบ Real-time
CMD ["python", "-u", "main.py"]