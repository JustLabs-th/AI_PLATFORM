# AI Platform Workspace

This directory groups the source repositories used by the PMIS SMART AI platform.

## Projects

| Directory | Responsibility |
|---|---|
| `PMIS-SMART-AI-SRT` | Next.js frontend |
| `ai-service` | Backend API and workflow control plane |
| `ai-worker` | GPU training and prediction worker |
| `edge-agent` | Edge device agent and workflow runtime |

## Source Bundle Policy

The original repositories remain in their original locations under `Projects`.

This grouped workspace excludes generated or machine-local content:

- `.git`
- `node_modules`
- `.next`
- Python virtual environments and caches
- build, coverage, artifact, and work directories
- compiled executables
- packaged archives
- frontend runtime logs

Install dependencies and build each project from its own source and lock files.

## Architecture

```text
PMIS-SMART-AI-SRT
        |
        v
    ai-service
      /     \
     v       v
ai-worker  edge-agent
```

The frontend calls the backend through the configured gateway. GPU jobs run in `ai-worker`. Published Workflow deployments and isolated Python runtimes run through `edge-agent`.

