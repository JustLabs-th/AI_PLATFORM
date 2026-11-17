#!/usr/bin/env python3
"""Install only the public Edge release key in a deployment .env file."""
import base64
import os
from pathlib import Path
import shutil
import sys
import tempfile
import time


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: set-edge-update-key.py PUBLIC_KEY_FILE ENV_FILE")
    key_path, env_path = map(Path, sys.argv[1:])
    key = key_path.read_text(encoding="ascii").strip()
    if len(base64.b64decode(key, validate=True)) != 32:
        raise SystemExit("invalid Ed25519 public key")

    mode = env_path.stat().st_mode & 0o777
    backup = env_path.with_name(f".env.bak-edge-key-{time.strftime('%Y%m%d-%H%M%S')}")
    shutil.copy2(env_path, backup)
    lines = [line for line in env_path.read_text().splitlines() if not line.startswith("EDGE_UPDATE_PUBLIC_KEY=")]
    lines.append(f"EDGE_UPDATE_PUBLIC_KEY={key}")
    fd, temporary = tempfile.mkstemp(dir=env_path.parent, prefix=".env-edge-key-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as output:
            output.write("\n".join(lines) + "\n")
            output.flush()
            os.fsync(output.fileno())
        os.chmod(temporary, mode)
        os.replace(temporary, env_path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    print(f"public key installed; previous env saved as {backup.name}")


if __name__ == "__main__":
    main()
