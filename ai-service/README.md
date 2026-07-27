# {service-name}

> Backend Service - part of the DX_FA platform.

## Getting Started

```bash
make install   # Install dependencies
make run       # Run locally
make test      # Run tests
```

## Project Structure
```
.
├── cmd/            # Entry points
├── internal/
│   ├── handler/    # HTTP handlers
│   ├── service/    # Business logic
│   └── repository/ # Data access
├── pkg/
└── docs/
```

## Environment Variables
| Variable | Description | Default |
|----------|-------------|---------|
| PORT     | HTTP port   | 8080    |
| DB_URL   | Database URL| -       |
