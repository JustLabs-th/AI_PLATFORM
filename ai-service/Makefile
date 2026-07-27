.PHONY: install run build test lint clean

install:
	go mod download

run:
	go run ./cmd/main.go

build:
	go build -o bin/service ./cmd/main.go

test:
	go test -v -race ./...

lint:
	golangci-lint run ./...

clean:
	rm -rf bin/
