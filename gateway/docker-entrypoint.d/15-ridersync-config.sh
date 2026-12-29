#!/bin/sh
set -eu
for name in AUTH_URL RIDE_URL RENTAL_URL EVENT_URL GPS_URL REALTIME_URL CHAT_URL; do
  eval "value=\${$name:-}"
  # Only origins, never paths or embedded credentials. Nginx templates are code.
  if ! printf '%s' "$value" | grep -Eq '^https://[A-Za-z0-9.-]+(:[0-9]+)?$'; then
    echo "$name must be an HTTPS origin without a trailing slash" >&2; exit 1
  fi
done
case "${PORT:-}" in ''|*[!0-9]*) echo 'PORT must be numeric' >&2;exit 1;; esac
printf '%s' "${PROXY_READ_TIMEOUT:-}" | grep -Eq '^[0-9]+s$' || exit 1
# Render and Docker supply the correct recursive resolver in resolv.conf.
DNS_RESOLVER=$(awk '/^nameserver / {print $2;exit}' /etc/resolv.conf)
export DNS_RESOLVER
# Variables exported here do not survive to the stock envsubst script, so write
# the resolver directly to its own included config instead.
printf 'resolver %s valid=30s ipv6=off;\n' "$DNS_RESOLVER" > /etc/nginx/conf.d/00-resolver.conf
: "${CORS_ORIGINS:?CORS_ORIGINS must contain explicit frontend origins}"
{
  echo 'map $http_origin $cors_origin {'
  echo 'default "";'
  oldifs=$IFS;IFS=,
  for origin in $CORS_ORIGINS; do
    printf '%s' "$origin" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]+)?$' || exit 1
    printf '"%s" "%s";\n' "$origin" "$origin"
  done
  IFS=$oldifs
  echo '}'
  echo 'map "$http_origin:$cors_origin" $cors_denied {'
  echo 'default 0;'
  echo '~^.+:$ 1;'
  echo '}'
} > /etc/nginx/conf.d/01-cors.conf

# Existing deployments without these optional origins retain a 404.
{
  for name in MEDIA_URL AI_URL; do
    eval "value=\${$name:-}"
    [ -n "$value" ] || continue
    if ! printf '%s' "$value" | grep -Eq '^https://[A-Za-z0-9.-]+(:[0-9]+)?$'; then
      echo "$name must be an HTTPS origin without a trailing slash" >&2
      exit 1
    fi
    case "$name" in
      MEDIA_URL) route=media ;;
      AI_URL) route=ai ;;
    esac
    printf '~^/api/v1/%s(?:/|$) %s;\n' "$route" "$value"
  done
} > /etc/nginx/conf.d/optional-services.map
