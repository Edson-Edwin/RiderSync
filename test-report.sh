#!/bin/bash
# test-report.sh
# Generates a clean, concise test report without the verbose junk

REPORT_FILE="test_report.txt"
LOG_FILE="test_debug.log"

echo -e "\n========================================" | tee -a $REPORT_FILE
echo "🚀 RiderSync Test Report" | tee -a $REPORT_FILE
echo "Date: $(date)" | tee -a $REPORT_FILE
echo "========================================" | tee -a $REPORT_FILE
echo "Running tests in the background. Please wait..."

> $LOG_FILE # Clear debug log

run_and_log() {
  local name=$1
  local cmd=$2
  local dir=$3
  
  echo -n "🧪 Testing $name... " | tee -a $REPORT_FILE
  # Use absolute path for log file
  local abs_log="$(pwd)/$LOG_FILE"
  > "$abs_log" # Clear log for this specific test
  if (cd "$dir" && eval "$cmd") >> "$abs_log" 2>&1; then
    echo "✅ PASS" | tee -a $REPORT_FILE
  else
    echo "❌ FAIL" | tee -a $REPORT_FILE
    echo "" | tee -a $REPORT_FILE
    echo "=================== ERROR DETAILS ===================" | tee -a $REPORT_FILE
    cat "$abs_log" | tee -a $REPORT_FILE
    echo "=====================================================" | tee -a $REPORT_FILE
    echo "" | tee -a $REPORT_FILE
    FAILURES=1
  fi
}



FAILURES=0

run_and_log "Frontend (Vitest)" "npm run test" "frontend"

for dir in services/chat-service services/event-service services/gps-service services/media-service services/notification-service services/routing-service services/websocket-service; do
  if [ -d "$dir" ]; then
    run_and_log "Go: $(basename $dir)" "go test ./..." "$dir"
  fi
done

run_and_log "Python: AI Service" "python3 -m pytest test_ai_service.py" "services/ai-service"

for dir in services/auth-service services/rental-service services/ride-service; do
  if [ -d "$dir" ]; then
    run_and_log "Java: $(basename $dir)" "mvn test -q" "$dir"
  fi
done

echo "========================================" | tee -a $REPORT_FILE
if [ $FAILURES -eq 0 ]; then
  echo "✅ ALL TESTS PASSED PERFECTLY!" | tee -a $REPORT_FILE
else
  echo "❌ SOME TESTS FAILED." | tee -a $REPORT_FILE
fi
echo "========================================" | tee -a $REPORT_FILE

exit $FAILURES
