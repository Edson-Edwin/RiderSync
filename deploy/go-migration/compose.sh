#!/usr/bin/env bash
# Keep the project name, network, volumes and published ports of the root Compose file.
set -euo pipefail
cd "$(dirname "$0")/../.."
files=(-f docker-compose.yml)
case "${1:-}" in
    java) services=() ;;
    rentals) services=(rental) ;;
    rides) services=(rental ride) ;;
    go) services=(rental ride auth) ;;
    *) echo 'Usage: compose.sh {java|rentals|rides|go} <compose options and command>' >&2; exit 2 ;;
esac
shift
if ((${#services[@]})); then
    files+=(-f deploy/go-migration/schema.yml)
    for name in "${services[@]}"; do
        files+=(-f "deploy/go-migration/$name.yml")
    done
fi
exec docker compose "${files[@]}" --profile full "$@"
