"""just-mango-ai python-worker (compute plane).

This package implements a pull-based, stateless worker that:
- registers with control plane
- sends heartbeat
- pulls jobs
- executes jobs with bounded concurrency
- reports progress and completion

No inbound ports are opened.
"""
