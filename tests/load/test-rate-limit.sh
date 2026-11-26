#!/usr/bin/env bash
# Exercise the local auth limiter against an empty JSON payload.
set -eu
port=${GATEWAY_PORT:-8001}
reached=0
limited=0
for ((i=0; i<110; i++)); do
  status=$(curl --max-time 4 -sS -o /dev/null -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' -d '{}' "http://127.0.0.1:$port/api/v1/auth/login")
  case "$status" in
    400|401|422) reached=$((reached + 1));;
    429) limited=$((limited + 1));;
    *) echo "Unexpected response $status" >&2; exit 1;;
  esac
done
echo "Requests reaching auth: $reached. Requests limited: $limited."
(( reached > 0 && limited > 0 ))
