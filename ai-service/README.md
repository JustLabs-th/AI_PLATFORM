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

## Local mock data

The local Docker Compose override loads `seeds/local_mock_data.sql` when it
creates a new PostgreSQL data volume. The seed contains:

- one active project (`smart-factory-demo`);
- five online Edge devices;
- five connected cameras per Edge (25 cameras total).

To apply the seed to an existing local database:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml exec -T postgres \
  psql -U jmadmindb -d ai_db < seeds/local_mock_data.sql
```
