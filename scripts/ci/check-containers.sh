#!/usr/bin/env bash
# Parse the same contexts as local development and hosted QA, without starting services.
set -euo pipefail
cd "$(dirname "$0")/../.."
docker compose --env-file .env.example --profile '*' config --quiet
docker buildx bake -f docker-bake.ci.hcl --print hybrid realtime-suite mobile-suite |
  python3 -c '
import json, sys
from pathlib import Path
root = Path.cwd()
targets = json.load(sys.stdin)["target"]
for name, spec in targets.items():
    context = (root / spec["context"]).resolve()
    dockerfile = (context / spec["dockerfile"]).resolve()
    if not context.is_relative_to(root) or not dockerfile.is_relative_to(root):
        sys.exit(f"{name} references a path outside the repository")
    if not dockerfile.is_file() or not (context / ".dockerignore").is_file():
        sys.exit(f"{name} is missing its Dockerfile or context filter")
    if not spec.get("tags"):
        sys.exit(f"{name} has no image tag")
print(f"Validated {len(targets)} Docker Bake targets")
'
