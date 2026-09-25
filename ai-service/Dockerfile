FROM golang:1.24-alpine AS builder
ARG APP_VERSION=dev
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-X main.appVersion=${APP_VERSION}" -o ai-service ./cmd/api
RUN CGO_ENABLED=0 GOOS=linux go build -o migrate ./cmd/migrate

FROM alpine:3.21
# python3 runs the sandboxed dry-run of generated Workflow logic
# (internal/usecase/quicksetup/dryrun.go); it never runs user workloads.
RUN apk add --no-cache ffmpeg python3
WORKDIR /app
COPY --from=builder /app/ai-service .
COPY --from=builder /app/migrate .
COPY --from=builder /app/migrations ./migrations
EXPOSE 8084
CMD ["./ai-service"]
