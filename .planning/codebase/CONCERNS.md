---
last_mapped_commit: f4b3c69666d1f67cdb0418d71982b8b2eadeb162
last_mapped_at: 2026-09-21
---
# Codebase Concerns & Systematic Architecture Audit

**Analysis Date:** 2026-09-21

## Executive Summary

A systematic, evidence-based engineering audit was conducted across all 12 platform components of RiderSync (React/Vite frontend, Flutter mobile client, 2 Java Spring Boot services, 7 Go services, 1 Python FastAPI service, and Nginx gateway).

The audit identified critical architectural vulnerabilities, security bypasses, data-loss vectors, and scalability bottlenecks requiring prioritized modernization.

---

## Detailed Findings Ledger (P0 through P4)

### [P0] Critical Security / Data-Loss / Production Blockers

#### ISSUE-P0-01: Password Reset Token Leaked in API Response (Account Takeover)

- **Severity:** P0
- **Service:** `auth-service`
- **File:** `services/auth-service/src/main/java/com/ridersync/auth/controller/AuthController.java`
- **Line/Range:** Lines 73–77
- **Problem:** When an unauthenticated user requests a password reset via `POST /api/v1/auth/password-reset-request`, the server returns the generated reset token directly in the JSON response payload.
- **Evidence:**
  ```java
  @PostMapping("/password-reset-request")
  public ResponseEntity<Map<String, String>> requestPasswordReset(@Valid @RequestBody AuthDto.PasswordResetRequest request) {
      String token = authService.createPasswordResetToken(request.getEmail());
      return ResponseEntity.ok(Map.of("message", "Password reset instructions sent", "token", token));
  }
  ```
- **Impact:** Complete account takeover. An attacker knowing any target user's email address receives the reset token in the response and can immediately reset the password via `POST /api/v1/auth/password-reset-confirm`.
- **Recommended Solution:** Remove the `token` key from the HTTP response. Return only `{"message": "If this email is registered, reset instructions have been sent."}`. Deliver the token strictly through the transactional outbox email notification pipeline.
- **Regression Risk:** Low. Frontend tests or integration tests expecting `token` in the HTTP response must be updated to inspect email mocks.
- **Tests Required:** Integration test verifying `POST /api/v1/auth/password-reset-request` returns HTTP 200 without exposing the token in headers or body.
- **Dependencies:** None.

---

#### ISSUE-P0-02: Public Exposure of Private Rides and Deterministic Join Codes

- **Severity:** P0
- **Service:** `ride-service`
- **File:** `services/ride-service/src/main/java/com/ridersync/rides/security/SecurityConfig.java`, `services/ride-service/src/main/java/com/ridersync/rides/service/RideService.java`
- **Line/Range:** `SecurityConfig.java:31`, `RideService.java:127,137-141,545,560-571`
- **Problem:** All `GET /api/v1/rides/**` endpoints are marked `permitAll()`. `getAllRides()` queries `findAll()`, returning private rides to anonymous callers. `mapToRideResponse()` serializes `joinCode` in every response. Furthermore, `generateDeterministicJoinCode()` uses a hardcoded static salt (`RIDESYNC_SECURE_SALT_99`) to derive join codes from `rideId`.
- **Evidence:**
  `SecurityConfig.java:31`:
  ```java
  .requestMatchers(HttpMethod.GET, "/api/v1/rides", "/api/v1/rides/**").permitAll()
  ```
  `RideService.java:545`:
  ```java
  .joinCode(ride.getJoinCode())
  ```
  `RideService.java:563`:
  ```java
  String salt = "RIDESYNC_SECURE_SALT_99";
  ```
- **Impact:** Any unauthenticated actor can retrieve all private rides and their join codes via `GET /api/v1/rides` or `GET /api/v1/rides/{id}`, and join private groups via `POST /api/v1/rides/join-by-code/{code}` without invitation.
- **Recommended Solution:**
  1. Enforce authentication on all ride access endpoints except public ride discovery.
  2. Filter `getAllRides` by `privacy = 'PUBLIC'` unless the user is an accepted participant or ride creator.
  3. Strip `joinCode` from `RideResponse` unless caller is the creator/leader.
  4. Generate cryptographically secure random join codes (`SecureRandom`) rather than deterministic hashes.
- **Regression Risk:** Low to medium. Client screens displaying public previews must use a dedicated public endpoint.
- **Tests Required:** Security tests asserting 401/403 when anonymous or non-member users request private ride details.
- **Dependencies:** `frontend` and `mobile` must pass Authorization headers on ride GET requests.

---

#### ISSUE-P0-03: Missing JWT Expiration Validation in Go Gin Middleware

- **Severity:** P0
- **Service:** `event-service`
- **File:** `services/event-service/internal/interfaces/http/middleware/auth.go`
- **Line/Range:** Lines 28–78
- **Problem:** `verifyHMACJWT()` manually splits and decodes the JWT payload into `jwtClaims` (`Sub`, `UserID`), but completely omits reading or verifying the `exp` (expiration) claim.
- **Evidence:**
  ```go
  type jwtClaims struct {
      Sub    string `json:"sub"`
      UserID string `json:"user_id"`
  }
  ```
  The function computes HMAC, unmarshals into `jwtClaims`, and immediately returns without comparing expiration against `time.Now()`.
- **Impact:** Any expired JWT token remains valid indefinitely for all protected event actions (create, update, delete, RSVP).
- **Recommended Solution:** Replace custom parser with standard `github.com/golang-jwt/jwt/v5` verifying HMAC algorithm, signature, and standard registered claims (`exp`, `nbf`, `iat`).
- **Regression Risk:** Low.
- **Tests Required:** Unit test passing a token with `exp` in the past and asserting HTTP 401.
- **Dependencies:** None.

---

#### ISSUE-P0-04: Chat State Maintained Entirely In-Memory (Zero Persistence)

- **Severity:** P0
- **Service:** `chat-service`
- **File:** `services/chat-service/main.go`
- **Line/Range:** Lines 31–40, 134–136
- **Problem:** `ChatStore` maintains chat rooms and messages in a Go `map[string][]ChatMessage` in memory.
- **Evidence:**
  ```go
  type ChatStore struct {
      sync.RWMutex
      messages map[string][]ChatMessage
      rooms    map[string]ChatRoom
  }
  ```
- **Impact:** Total data loss of all user messages and chat rooms on container restart, deployment, or crash. Horizontal scaling is impossible because clients connected to different pods will not see each other's messages. Unbounded memory growth leading to OOM kills.
- **Recommended Solution:** Migrate message storage to PostgreSQL or ScyllaDB/Cassandra with Redis Pub/Sub for cross-pod real-time synchronization.
- **Regression Risk:** Medium (requires DB migration and repository abstraction).
- **Tests Required:** Integration tests asserting message retrieval persists across service reboots.
- **Dependencies:** PostgreSQL schema addition or dedicated table.

---

#### ISSUE-P0-05: False Positives in Outbox Event Publishers (Silent Event Loss)

- **Severity:** P0
- **Service:** `auth-service`, `event-service`
- **File:** `services/auth-service/src/main/java/com/ridersync/auth/service/OutboxEventProcessor.java`, `services/event-service/internal/infrastructure/kafka/outbox_publisher.go`
- **Line/Range:** `OutboxEventProcessor.java:42-45`, `outbox_publisher.go:88-98`
- **Problem:** Both outbox publishers invoke asynchronous Kafka write methods (`kafkaTemplate.send()` and `producer.Produce()`) without waiting for delivery confirmation before marking events published in the database.
- **Evidence:**
  `OutboxEventProcessor.java`:
  ```java
  kafkaTemplate.send(event.getTopic(), event.getId().toString(), event.getPayload());
  event.setPublished(true);
  outboxEventRepository.save(event);
  ```
  `outbox_publisher.go`:
  ```go
  err = o.producer.Produce(..., nil)
  if err == nil {
      publishedIDs = append(publishedIDs, id)
  }
  ```
- **Impact:** If Kafka is transiently unavailable, the async future/delivery channel fails in the background after the database record has already been marked `published_at = NOW()`. The event is permanently marked published and never retried, leading to lost OTP emails, user sync failures, and notification drops.
- **Recommended Solution:**
  1. In Spring Boot: Call `.get(5, TimeUnit.SECONDS)` on the future or update `published` inside the completion callback.
  2. In Go: Pass a delivery channel to `producer.Produce` and verify delivery receipt before committing the outbox transaction.
- **Regression Risk:** Low.
- **Tests Required:** Fault-injection test shutting down Kafka during outbox execution and verifying rows remain unpublished.
- **Dependencies:** None.

---

### [P1] High-Impact Correctness & Reliability

#### ISSUE-P1-01: Routing Service Bypasses Authentication and Rate Limiting Permanently

- **Severity:** P1
- **Service:** `routing-service`
- **File:** `services/routing-service/main.go`
- **Line/Range:** Lines 201–215, 217–237
- **Problem:** `extractUserIDFromJWT()` does not verify JWT signatures and assigns `"guest-" + ip` to any unauthenticated caller. Furthermore, the in-memory rate limiter `rulesPerMinute` never resets or purges keys.
- **Evidence:**
  ```go
  if !strings.HasPrefix(auth, "Bearer ") {
      return "guest-" + ip
  }
  // Simplified JWT extraction - in production use a proper JWT library
  ```
- **Impact:** Unauthenticated users can consume routing and geocoding services freely. Once an IP or user reaches 100 total requests, they are permanently blocked with HTTP 429 until the service binary is restarted. Unbounded memory leak as map grows indefinitely.
- **Recommended Solution:** Verify JWT using standard crypto library; use Redis-based sliding-window rate limiting with TTL expiration.
- **Regression Risk:** Medium (frontend guest mode may need guest tokens).
- **Tests Required:** Rate limiter unit tests checking reset behavior after 1 minute; token verification tests.

---

#### ISSUE-P1-02: Missing Upstream Routing Engine Container (`GraphHopper`)

- **Severity:** P1
- **Service:** `ride-service`, Docker infrastructure
- **File:** `services/ride-service/src/main/java/com/ridersync/rides/client/GraphHopperClient.java`, `docker-compose.yml`
- **Line/Range:** `GraphHopperClient.java:20`, `docker-compose.yml`
- **Problem:** `ride-service` expects GraphHopper at `http://graphhopper:8989`, but no GraphHopper service is configured in `docker-compose.yml`.
- **Evidence:** `docker-compose.yml` specifies `GRAPHHOPPER_URL: http://graphhopper:8989` in environment, but defines no `graphhopper` service container.
- **Impact:** All matrix distance calculations and route generations fail with connection refused and degrade to straight-line Euclidean/Haversine calculations.
- **Recommended Solution:** Provision a GraphHopper container in `docker-compose.yml` mounting OSM data (`data/osm/` or `data/gh_new/`), or configure an external routing provider.
- **Regression Risk:** High resource footprint (requires ~2-4GB RAM for GraphHopper graph caching).
- **Tests Required:** End-to-end route calculation test verifying real road network geometry.

---

#### ISSUE-P1-03: Mobile App Hardcoded Private IP and Inconsistent Routes

- **Severity:** P1
- **Service:** `mobile`
- **File:** `mobile/lib/core/network/api_client.dart`, `mobile/lib/services/api_service.dart`
- **Line/Range:** `api_client.dart:11`, `api_service.dart:188,218`
- **Problem:**
  1. Default base URL is hardcoded to developer LAN IP `http://192.168.1.8:8000/api/v1`.
  2. `ApiService` calls non-existent routes `$baseUrl/motorcycles` and `$baseUrl/emergency-contacts`, which fail with 404 (actual backend routes are `/api/v1/users/me/motorcycles` and `/api/v1/users/me/emergency-contacts`).
- **Impact:** Mobile app fails to load motorcycles and emergency contacts in production environments.
- **Recommended Solution:** Fix endpoints to align with backend contracts; make `API_BASE_URL` dynamically configurable via build flavors / environment config.
- **Regression Risk:** Low.
- **Tests Required:** Integration tests asserting profile, motorcycle, and emergency contact loads succeed against real backend mock.

---

#### ISSUE-P1-04: Off-Route Detection Integer Overflow Under High Deviation

- **Severity:** P1
- **Service:** `gps-service`
- **File:** `services/gps-service/main.go`
- **Line/Range:** Lines 421–449
- **Problem:** When a rider is far off-route, their coordinates fall outside the bounding boxes of all waypoint segments. The loop completes without updating `minDist`, leaving it at `math.MaxFloat64`. Line 448 then casts `int(minDist)`.
- **Evidence:**
  ```go
  minDist := math.MaxFloat64
  ...
  DistanceOffRouteM: int(minDist)
  ```
- **Impact:** In Go on 64-bit platforms, casting `math.MaxFloat64` to `int` causes integer overflow resulting in negative distance or `MinInt64`. The client receives corrupt off-route telemetry.
- **Recommended Solution:** If no segments pass bounding-box filtering, perform a full point-to-segment distance calculation to the nearest waypoint, or clamp `minDist` before integer conversion.
- **Regression Risk:** Low.
- **Tests Required:** Unit test with coordinates 50km away from any route waypoint.

---

#### ISSUE-P1-05: Missing Database Migrations Runner in Event Service Deployment

- **Severity:** P1
- **Service:** `event-service`, Docker infrastructure
- **File:** `services/event-service/migrations/`, `docker-compose.yml`
- **Problem:** `event-service` migrations (`001_initial_schema.up.sql`, `002_events_enhancement.up.sql`) are not executed automatically on startup, unlike Java Flyway migrations.
- **Impact:** Starting the system on a fresh database leaves `event_db` empty, causing immediate 500 errors on all event endpoints.
- **Recommended Solution:** Embed migrations into binary using `embed.FS` and apply with `golang-migrate` during startup, or include a migration entrypoint in Docker.
- **Regression Risk:** Low.
- **Tests Required:** Clean database startup test verifying tables exist.

---

### [P2] Significant Architecture & Maintainability

#### ISSUE-P2-01: Mock Implementations in Production Services

- **Severity:** P2
- **Service:** `media-service`, `ai-service`, `ride-service`
- **File:** `services/media-service/main.go:36`, `services/ai-service/main.py:41`, `services/ride-service/src/main/java/com/ridersync/rides/service/UserEventConsumer.java:24`
- **Problem:**
  - `media-service` hardcodes `{"url": "https://cdn.ridersync.com/assets/mock_image.png"}`.
  - `ai-service` sorts waypoints alphabetically by `(latitude, longitude)` rather than running TSP / route optimization.
  - `UserEventConsumer` logs and drops `user.created` messages without persisting shadow records.
- **Impact:** System relies on stubbed behavior, creating hidden dependencies and preventing true autonomous service isolation.
- **Recommended Solution:** Implement real S3 multipart upload for media, integrate GraphHopper TSP or real safety heuristics, and persist shadow user profiles in `ride_db`.

---

#### ISSUE-P2-02: Missing Circuit Breakers and Timeouts in Inter-Service HTTP Calls

- **Severity:** P2
- **Service:** `ride-service`
- **File:** `services/ride-service/src/main/java/com/ridersync/rides/client/AuthServiceClient.java`
- **Line/Range:** Line 26
- **Problem:** `RestTemplate` is instantiated with default constructor without explicit connection timeout, read timeout, or Resilience4j circuit breakers.
- **Impact:** If `auth-service` experiences degradation or latency spikes, threads in `ride-service` become blocked, risking thread exhaustion.
- **Recommended Solution:** Configure `ClientHttpRequestFactory` with 2s connect and 3s read timeouts; wrap remote calls in Resilience4j circuit breakers.

---

#### ISSUE-P2-03: Plaintext JWT Secret Committed in Configuration Files

- **Severity:** P2
- **Service:** Platform-wide
- **File:** `docker-compose.yml`, `services/auth-service/src/main/resources/application.yml`
- **Problem:** Default shared secret `roadsync-secret-key-change-in-production-min-32-chars-long` is committed to git.
- **Impact:** High security vulnerability if deployed without strictly overriding environment variables in production.
- **Recommended Solution:** Enforce startup validation that fails if default secrets are detected in production profile; manage secrets through HashiCorp Vault or AWS Secrets Manager.

---

### [P3] Improvements & Optimization

- **ISSUE-P3-01:** Frontend stores auth tokens in `localStorage` instead of HttpOnly SameSite cookies (`frontend/src/api.js:11`).
- **ISSUE-P3-02:** Nginx gateway lacks rate limiting zones (`limit_req_zone`) and TLS termination configuration (`gateway/nginx.conf`).
- **ISSUE-P3-03:** `gps-service` spawns unmanaged goroutines on cache evictions (`services/gps-service/main.go:152`).
- **ISSUE-P3-04:** Missing automated CI/CD pipeline definition files in `.github/workflows/`.

---

### [P4] Minor & Cosmetic

- **ISSUE-P4-01:** Duplicate API client implementations in `mobile/lib/` (`ApiClient` vs `ApiService`).
- **ISSUE-P4-02:** Missing docstrings and inconsistent error response schemas across Go and Spring Boot services.

---

## Scaling Limits & Bottlenecks

1. **Redis Geospatial Single-Thread Limit:**
   - In `gps-service`, high-frequency updates execute `GEOADD riders:geo` in a single Redis key. At scale (>10,000 active riders), this single key becomes a Redis cluster bottleneck. Sharding into regional geospatial keys is required.
2. **Jsprit N*N Matrix Computation:**
   - In `ride-service`, calculating TSP across 25 waypoints triggers 625 async matrix calls. Without GraphHopper distance matrix batching, this exhausts thread pools.

---

*Concerns audit: 2026-09-21*
