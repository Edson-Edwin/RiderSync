#!/usr/bin/env bash
set -euo pipefail

# Retry downloads, never the tests themselves. The HTTP/1.1 fallback handles
# transient HTTP/2 INTERNAL_ERROR responses from a Go module proxy.
for attempt in 1 2 3; do
  if [ "$attempt" -eq 1 ]; then
    if go mod download; then exit 0; fi
  else
    if GODEBUG="${GODEBUG:+${GODEBUG},}http2client=0" go mod download; then exit 0; fi
  fi
  if [ "$attempt" -lt 3 ]; then sleep "$((attempt * 2))"; fi
done
echo "Go dependency download failed after three attempts." >&2
exit 1
