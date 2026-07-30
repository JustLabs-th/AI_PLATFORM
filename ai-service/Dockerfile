FROM golang:1.24-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o ai-service ./cmd/api

FROM alpine:3.21
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY --from=builder /app/ai-service .
EXPOSE 8084
CMD ["./ai-service"]
