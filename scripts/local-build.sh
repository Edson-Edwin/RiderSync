#!/usr/bin/env bash
# Build Compose images serially on a capped BuildKit worker.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  echo 'Usage: scripts/local-build.sh [--profile NAME]... [SERVICE...]'
  echo 'Build the active Compose services, or just the named images.'
  exit 0
fi

compose=(docker compose)
while [[ ${1:-} == --profile ]]; do
  if [[ -z ${2:-} ]]; then
    echo '--profile requires a profile name' >&2
    exit 2
  fi
  compose+=(--profile "$2")
  shift 2
done

# Compose resolves profiles and overrides. Do not print the interpolated
# configuration, which can contain credentials.
services=$("${compose[@]}" config --format json -- "$@" | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
for name in sys.argv[1:] or services:
    if "build" in services[name]:
        print(name)
' "$@")
if [[ -z $services ]]; then
  echo 'The selected services use prebuilt images.'
  exit 0
fi

# Buildx refuses to create an existing name. This also prevents concurrent
# invocations from sharing a worker that the other invocation will release.
builder=ridersync-local-build
docker buildx create --name "$builder" --driver docker-container \
  --driver-opt memory=2g,memory-swap=2g,cpu-period=100000,cpu-quota=200000 \
  --driver-opt default-load=true,restart-policy=no \
  --buildkitd-config deploy/buildkitd.local.toml
cleanup() {
  local status=$?
  # Reuse the cache volume next time, without keeping a daemon running.
  docker buildx rm --keep-state "$builder" || exit 1
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

while IFS= read -r service; do
  "${compose[@]}" build --builder "$builder" -- "$service"
done <<< "$services"
