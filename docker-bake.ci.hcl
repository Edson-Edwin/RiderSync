// Images are loaded into the isolated test runner; nothing is published.
group "hybrid" { targets = ["auth", "rides", "rentals", "events", "chat", "gps", "realtime", "go-auth", "go-ride", "go-rental", "schema-migration"] }
group "realtime-suite" { targets = ["chat", "gps", "realtime", "notifications", "gateway"] }
group "mobile-suite" { targets = ["auth", "rides", "rentals", "events", "chat", "gps", "realtime", "media-mobile"] }

target "media-mobile" {
  context = "services/media-service"
  dockerfile = "Dockerfile"
  tags = ["ridersync-dev-media-service:latest"]
  cache-from = ["type=gha,scope=ci-mobile-media"]
  cache-to = ["type=gha,scope=ci-mobile-media,mode=max,ignore-error=true"]
}

target "auth" {
  context = "services/auth-service"
  dockerfile = "Dockerfile"
  tags = ["ridersync-render-auth:test"]
  cache-from = ["type=gha,scope=ci-auth"]
  cache-to = ["type=gha,scope=ci-auth,mode=max,ignore-error=true"]
}

target "rides" {
  context = "services/ride-service"
  dockerfile = "Dockerfile"
  tags = ["ridersync-render-rides:test"]
  cache-from = ["type=gha,scope=ci-rides"]
  cache-to = ["type=gha,scope=ci-rides,mode=max,ignore-error=true"]
}

target "rentals" {
  context = "services/rental-service"
  dockerfile = "Dockerfile"
  tags = ["ridersync-render-rentals:test"]
  cache-from = ["type=gha,scope=ci-rentals"]
  cache-to = ["type=gha,scope=ci-rentals,mode=max,ignore-error=true"]
}

target "events" {
  context = "services/event-service"
  dockerfile = "Dockerfile"
  tags = ["ridersync-render-events:test"]
  cache-from = ["type=gha,scope=ci-events"]
  cache-to = ["type=gha,scope=ci-events,mode=max,ignore-error=true"]
}

target "chat" {
  context = "."
  dockerfile = "services/chat-service/Dockerfile"
  tags = ["ridersync-render-chat:test"]
  cache-from = ["type=gha,scope=ci-chat"]
  cache-to = ["type=gha,scope=ci-chat,mode=max,ignore-error=true"]
}

target "gps" {
  context = "."
  dockerfile = "services/gps-service/Dockerfile"
  tags = ["ridersync-render-gps:test"]
  cache-from = ["type=gha,scope=ci-gps"]
  cache-to = ["type=gha,scope=ci-gps,mode=max,ignore-error=true"]
}

target "realtime" {
  context = "."
  dockerfile = "services/websocket-service/Dockerfile"
  tags = ["ridersync-render-realtime:test"]
  cache-from = ["type=gha,scope=ci-realtime"]
  cache-to = ["type=gha,scope=ci-realtime,mode=max,ignore-error=true"]
}

target "notifications" {
  context = "."
  dockerfile = "services/notification-service/Dockerfile"
  tags = ["ridersync-render-notifications:test"]
  cache-from = ["type=gha,scope=ci-notifications"]
  cache-to = ["type=gha,scope=ci-notifications,mode=max,ignore-error=true"]
}

target "gateway" {
  context = "gateway"
  dockerfile = "Dockerfile"
  tags = ["ridersync-render-gateway:test"]
  cache-from = ["type=gha,scope=ci-gateway"]
  cache-to = ["type=gha,scope=ci-gateway,mode=max,ignore-error=true"]
}

target "schema-migration" {
  context = "."
  dockerfile = "deploy/go-migration/Dockerfile.migrate"
  tags = ["ridersync-schema-migration:local"]
  cache-from = ["type=gha,scope=ci-schema-migration"]
  cache-to = ["type=gha,scope=ci-schema-migration,mode=max,ignore-error=true"]
}

target "go-auth" {
  context = "."
  dockerfile = "deploy/go-migration/Dockerfile"
  args = { SERVICE = "auth-service" }
  tags = ["ridersync-auth-go:local"]
  cache-from = ["type=gha,scope=ci-go-auth"]
  cache-to = ["type=gha,scope=ci-go-auth,mode=max,ignore-error=true"]
}

target "go-ride" {
  context = "."
  dockerfile = "deploy/go-migration/Dockerfile"
  args = { SERVICE = "ride-service" }
  tags = ["ridersync-ride-go:local"]
  cache-from = ["type=gha,scope=ci-go-ride"]
  cache-to = ["type=gha,scope=ci-go-ride,mode=max,ignore-error=true"]
}

target "go-rental" {
  context = "."
  dockerfile = "deploy/go-migration/Dockerfile"
  args = { SERVICE = "rental-service" }
  tags = ["ridersync-rental-go:local"]
  cache-from = ["type=gha,scope=ci-go-rental"]
  cache-to = ["type=gha,scope=ci-go-rental,mode=max,ignore-error=true"]
}
