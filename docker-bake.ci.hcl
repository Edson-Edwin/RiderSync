// Images are loaded into the isolated test runner; nothing is published.
group "hybrid" { targets = ["auth", "rides", "rentals", "events", "chat", "gps", "realtime"] }
group "realtime-suite" { targets = ["chat", "gps", "realtime", "notifications", "gateway"] }
group "mobile-suite" { targets = ["auth", "rides", "rentals", "events", "chat", "gps", "realtime", "media-mobile"] }

target "media-mobile" {
  context = "."
  dockerfile = "services/media-service/Dockerfile"
  tags = ["ridersync-dev-media-service:latest"]
  cache-from = ["type=gha,scope=ci-mobile-media"]
  cache-to = ["type=gha,scope=ci-mobile-media,mode=max,ignore-error=true"]
}

target "_java-ci" {
  secret = [{ id = "maven_settings", src = "scripts/ci/maven-central-mirror.xml" }]
}

target "auth" {
  inherits = ["_java-ci"]
  context = "services/auth-service"
  dockerfile = "Dockerfile"
  tags = ["ridersync-render-auth:test"]
  cache-from = ["type=gha,scope=ci-auth"]
  cache-to = ["type=gha,scope=ci-auth,mode=max,ignore-error=true"]
}

target "rides" {
  inherits = ["_java-ci"]
  context = "services/ride-service"
  dockerfile = "Dockerfile"
  tags = ["ridersync-render-rides:test"]
  cache-from = ["type=gha,scope=ci-rides"]
  cache-to = ["type=gha,scope=ci-rides,mode=max,ignore-error=true"]
}

target "rentals" {
  inherits = ["_java-ci"]
  context = "services/rental-service"
  dockerfile = "Dockerfile"
  tags = ["ridersync-render-rentals:test"]
  cache-from = ["type=gha,scope=ci-rentals"]
  cache-to = ["type=gha,scope=ci-rentals,mode=max,ignore-error=true"]
}

target "events" {
  context = "."
  dockerfile = "services/event-service/Dockerfile"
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
