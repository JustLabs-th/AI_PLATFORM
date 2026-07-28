# ── Build stage ───────────────────────────────────────────────────────────────
FROM golang:1.23-alpine AS builder
WORKDIR /src
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o edge-agent .

# ── Runtime stage ─────────────────────────────────────────────────────────────
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata python3 py3-pip py3-virtualenv

WORKDIR /app
COPY --from=builder /src/edge-agent .
COPY --from=builder /src/python_tools /app/python_tools

# Default model and token dirs — override with volumes or env vars
RUN mkdir -p /var/lib/edge-agent/models /var/lib/edge-agent/runtimes /var/lib/edge-agent/event-spool \
    && chmod 700 /var/lib/edge-agent/event-spool

ENV TOKEN_FILE=/var/lib/edge-agent/token
ENV MODEL_DIR=/var/lib/edge-agent/models
ENV RUNTIME_DIR=/var/lib/edge-agent/runtimes
ENV EVENT_SPOOL_DIR=/var/lib/edge-agent/event-spool
ENV PYTHON_EXECUTABLE=python3
ENV PYTHON_VERSION=3.12
ENV PYTHONPATH=/app/python_tools

ENTRYPOINT ["/app/edge-agent"]
