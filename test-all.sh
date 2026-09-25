#!/bin/bash
# test-all.sh
# A unified script to run all tests across the RiderSync monorepo

echo "========================================"
echo "🚀 Starting RiderSync Global Test Suite"
echo "========================================"

# 1. Frontend Tests (Vitest)
echo -e "\n🧪 [1/5] Running Frontend Unit Tests (Vitest)..."
cd frontend
npm run test || { echo "❌ Frontend tests failed"; exit 1; }
cd ..

# 2. Go Backend Tests
echo -e "\n🧪 [2/5] Running Go Microservice Tests..."
cd services
# Loop through Go directories to test individually
for dir in chat-service event-service gps-service media-service notification-service routing-service websocket-service; do
  if [ -d "$dir" ]; then
    echo "  -> Testing $dir..."
    (cd "$dir" && go test ./...) || { echo "❌ Go test failed in $dir"; exit 1; }
  fi
done
cd ..

# 3. Python Tests (AI Service)
echo -e "\n🧪 [3/5] Running Python AI Service Tests..."
cd services/ai-service
python3 -m pytest test_ai_service.py || { echo "❌ Python AI tests failed"; exit 1; }
cd ../..

# 4. Java Tests (Maven)
echo -e "\n🧪 [4/5] Running Java Microservice Tests..."
for dir in services/auth-service services/rental-service services/ride-service; do
  if [ -d "$dir" ]; then
    echo "  -> Testing $dir..."
    (cd "$dir" && mvn test) || { echo "❌ Java test failed in $dir"; exit 1; }
  fi
done

echo -e "\n✅ All Local Unit & Integration Tests Passed Successfully!"
echo "Note: E2E (Playwright) and API Integration (tests/e2e-api) tests require docker-compose to be running."
