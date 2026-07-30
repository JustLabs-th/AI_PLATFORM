# Edge Agent

Outbound-only Go agent for Edge registration, heartbeat, camera capture/live preview, Workflow
runtime installation and supervision, model synchronization, and durable Event delivery.

## Requirements

- Go 1.23 for source builds
- Linux/ARM64 for the current Jetson target
- Python runtime required by published Workflow locks
- FFmpeg for RTSP camera features
- Network access from Edge to the AI Service gateway

## Configure

```bash
cp .env.example .env
```

The normal device configuration file is `/var/lib/edge-agent/config.json`. The API token belongs in
`/var/lib/edge-agent/token` with mode `0600`, not in the JSON file or source control.

## Verify and build

```bash
go test ./...
go test -race ./...
go vet ./...
go build ./...
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o edge-agent-linux-arm64 .
docker build -t edge-agent:local .
```

## Install on Jetson

```bash
sudo install -m 0755 edge-agent-linux-arm64 /usr/local/bin/edge-agent
sudo install -d -m 0700 /var/lib/edge-agent
sudo systemctl daemon-reload
sudo systemctl enable --now edge-agent
systemctl status edge-agent --no-pager
curl -s http://localhost:9090/api/status
```

Deploy AI Service support for a new Edge contract before deploying the corresponding agent. The
agent reports its version/runtime capabilities in heartbeat so unsupported work can be rejected
cleanly.

## Troubleshooting

- Heartbeat `401`: rotate/install the correct per-device token.
- Heartbeat `404/405`: verify `SERVER_URL` includes the deployed `/api/ai` gateway prefix.
- Camera disconnected: verify routing and run FFmpeg locally without logging credential-bearing
  RTSP URLs.
- Service stop timeout: inspect child Workflow/FFmpeg processes and ensure they are tied to the
  agent cancellation context.
