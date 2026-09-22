---
last_mapped_commit: f4b3c69666d1f67cdb0418d71982b8b2eadeb162
last_mapped_at: 2026-09-21
---
# Coding Conventions

**Analysis Date:** 2026-09-21

## Naming Patterns

**Files:**

- Java: PascalCase (`AuthService.java`, `RideParticipant.java`)
- Go: snake_case (`outbox_publisher.go`, `event_repository.go`)
- React/JS: PascalCase for JSX components (`RideDetailsPane.jsx`), camelCase for hooks and utilities (`useGeolocation.js`, `api.js`)
- Dart: snake_case for all source files (`api_client.dart`, `secure_storage.dart`)

**Functions & Methods:**

- Java: camelCase (`getUserByEmail`, `createPasswordResetToken`, `optimizeWaypoints`)
- Go: PascalCase for exported identifiers (`SaveLocation`, `GetNearby`, `NewEventService`), camelCase for unexported helpers (`haversineDistanceMeters`, `processWithRetries`)
- JavaScript / Dart: camelCase (`apiFetch`, `setAuthToken`, `streamRideLocations`)

**Variables & Fields:**

- Java: camelCase (`userId`, `scheduledAt`, `tokenProvider`)
- Go: camelCase (`redisClient`, `kafkaWriter`, `routeHash`)
- Dart: camelCase (`authToken`, `requiresAuth`)
- JSON DTOs: Mixed convention — Java Spring uses snake_case via `@JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)` or `application.yml` (`property-naming-strategy: SNAKE_CASE`); Go services define explicit struct tags (e.g., `json:"ride_id"`).

**Types & Classes:**

- Java: PascalCase (`User`, `RideResponse`, `SecurityConfig`)
- Go: PascalCase (`LocationUpdate`, `GPSStore`, `Hub`)
- Dart: PascalCase (`UserModel`, `ApiClient`, `UnauthorizedException`)

## Code Style

**Formatting:**

- Java: Standard 4-space indentation, Google Java Style Guide conventions
- Go: Standard `gofmt` tabs
- JavaScript: 2-space indentation via ESLint / Prettier
- Dart: 2-space indentation enforced by `dart format` and `mobile/analysis_options.yaml`

**Linting:**

- Frontend: ESLint 9 (`eslint.config.js`, `frontend/package.json`)
- Flutter: `flutter_lints` 2.0.0 (`mobile/analysis_options.yaml`)
- Go: Go compiler checks; `golangci-lint` referenced in `CI-CD.md`

## Import Organization

**Java:**

1. Java standard library (`java.time.*`, `java.util.*`)
2. Jakarta EE (`jakarta.persistence.*`, `jakarta.validation.*`)
3. Spring Framework (`org.springframework.*`)
4. Third-party dependencies (`io.jsonwebtoken.*`)
5. Application internal packages (`com.ridersync.*`)

**Go:**

1. Standard library (`context`, `fmt`, `net/http`, `os`, `sync`, `time`)
2. External packages (`github.com/gin-gonic/gin`, `github.com/redis/go-redis/v9`)
3. Internal module packages (`github.com/ridersync/event-service/...`)

## Error Handling

**Java (Spring Boot):**

- Uses Spring's `ResponseStatusException` directly inside business logic (`throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found")`) instead of centralized `@RestControllerAdvice` exception handlers.
- Catch blocks frequently log warnings and fall back to in-memory calculations (e.g., `GraphHopperClient.java:51`).

**Go:**

- Standard Go `if err != nil` idiom.
- HTTP handlers use `http.Error(w, err.Error(), statusCode)` or Gin `c.AbortWithStatusJSON(status, gin.H{"error": ...})`.
- Goroutine consumers often log and sleep on error rather than crashing or using circuit breakers (`chat-service/main.go:83`).

**Frontend / JavaScript:**

- Centralized `apiFetch` in `frontend/src/api.js` wraps standard `fetch` with auto-retry logic on HTTP 502/503/504 and interceptor token refresh on HTTP 401.

**Dart / Mobile:**

- Custom typed exceptions in `mobile/lib/core/errors/exceptions.dart`: `ServerException`, `UnauthorizedException`, `NetworkException`.

## Logging

**Frameworks:**

- Java: SLF4J with Logback (`private static final Logger log = LoggerFactory.getLogger(...)`).
- Go: Standard library `log` with custom prefix tags (`[INFO]`, `[WARN]`, `[ERROR]`) in older services; Uber Zap (`zap.L().Info(...)`) in `event-service`.

**Logging Pitfalls Observed:**

- Plaintext logging of sensitive credentials: Cleartext OTPs and password reset tokens are logged to stdout in `services/notification-service/main.go:71,148-150`.

## Function Design

- Builders: Heavy usage of the Builder pattern in Java domain entities and DTOs (`User.builder()...build()`, `Ride.builder()...build()`).
- In-memory concurrency: Go handlers employ `sync.RWMutex` and `sync.Map` for state access. Singleflight (`golang.org/x/sync/singleflight`) is utilized in `gps-service` and `websocket-service` to deduplicate concurrent remote requests.

---

*Convention analysis: 2026-09-21*
