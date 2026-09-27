#!/bin/bash
dirs=(
  "services/event-service"
  "services/event-service/cmd/server"
  "services/event-service/internal/application/attendee"
  "services/event-service/internal/application/discovery"
  "services/event-service/internal/application/event"
  "services/event-service/internal/application/ticket"
  "services/event-service/internal/domain/attendee"
  "services/event-service/internal/domain/event"
  "services/event-service/internal/domain/ticket"
  "services/event-service/internal/infrastructure/kafka"
  "services/event-service/internal/infrastructure/postgres"
  "services/event-service/internal/interfaces/http/handlers"
  "services/event-service/internal/interfaces/http/middleware"
  "services/event-service/observability"
  "services/websocket-service/proto"
)

for dir in "${dirs[@]}"; do
  if [ -d "$dir" ]; then
    # Find the package name from the first .go file properly
    pkg=$(cat "$dir"/*.go 2>/dev/null | grep "^package " | head -n 1 | awk '{print $2}')
    
    # Default to the directory name if no package found
    if [ -z "$pkg" ]; then
      pkg=$(basename "$dir")
    fi

    echo -e "package $pkg\n\nimport \"testing\"\n\nfunc Test_Placeholder(t *testing.T) {\n\t// TODO: Add proper tests for $pkg\n}" > "$dir/placeholder_test.go"
    echo "Created test for $dir (package $pkg)"
  else
    echo "Directory not found: $dir"
  fi
done
