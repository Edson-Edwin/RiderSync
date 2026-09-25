#!/bin/bash
# test-rate-limit.sh
# Sends 100 requests rapidly to test if NGINX returns 429 Too Many Requests

echo "Testing Gateway Rate Limiting..."

SUCCESS_COUNT=0
RATE_LIMITED_COUNT=0
TARGET_URL="http://localhost:8080/api/auth/login"

for i in {1..100}; do
  HTTP_STATUS=$(curl -s -o /dev/null -w "%{http_code}" -X POST $TARGET_URL)
  if [ "$HTTP_STATUS" == "200" ] || [ "$HTTP_STATUS" == "201" ] || [ "$HTTP_STATUS" == "400" ]; then
    # We count 400 as success from a rate-limiting perspective because it reached the backend
    ((SUCCESS_COUNT++))
  elif [ "$HTTP_STATUS" == "429" ]; then
    ((RATE_LIMITED_COUNT++))
  fi
done

echo "Requests reaching backend (or valid errors): $SUCCESS_COUNT"
echo "Rate limited requests (429): $RATE_LIMITED_COUNT"

if [ "$RATE_LIMITED_COUNT" -gt 0 ]; then
    echo "✅ Rate limiting is working!"
    exit 0
else
    echo "❌ Rate limiting failed or is not configured."
    exit 1
fi
