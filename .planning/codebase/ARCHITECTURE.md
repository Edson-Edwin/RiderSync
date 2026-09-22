---
last_mapped_commit: f4b3c69666d1f67cdb0418d71982b8b2eadeb162
last_mapped_at: 2026-09-21
---
<!-- refreshed: 2026-09-21 -->

# Architecture

**Analysis Date:** 2026-09-21

## System Overview

```text
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                                 Client Tier                                             │
│    React / Vite Web Client (`frontend/`)      │    Flutter Mobile App (`mobile/`)      │
└──────────────────────────────────────────┬──────────────────────────────────────────────┘
                                           │ HTTP / WS / SSE
                                           ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                             API Gateway (`gateway/nginx.conf`)                          │
└───────┬──────────────┬──────────────┬──────────────┬──────────────┬──────────────┬──────┘
        │              │              │              │              │              │
        ▼              ▼              ▼              ▼              ▼              ▼
  ┌───────────┐  ┌───────────┐  ┌───────────┐  ┌───────────┐  ┌───────────┐  ┌───────────┐
  │auth-serv. │  │ride-serv. │  │gps-service│  │websocket- │  │event-serv.│  │routing-   │
  │Spring Boot│  │Spring Boot│  │   Go HTTP │  │service Go │  │  Gin / Go │  │service Go │
  │ (:8081)   │  │ (:8082)   │  │  (:8083)  │  │  (:8084)  │  │  (:8090)  │  │  (:8087)  │
  └─────┬─────┘  └─────┬─────┘  └─────┬─────┘  └─────┬─────┘  └─────┬─────┘  └─────┬─────┘
        │              │              │              │              │              │
        └──────────────┴───────┬──────┴──────────────┴──────────────┴──────────────┘
                               ▼
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                          Data & Message Backbone                                        │
│  - PostgreSQL 15 + PostGIS (`auth_db`, `ride_db`, `event_db`, `tracking_db`)             │
│  - Redis 7 (Geospatial index `riders:geo`, Pub/Sub, Rate Limits, Cache)                 │
│  - Apache Kafka (`ride.events`, `ride-telemetry`, `user.created`, `otp.requested`)      │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

## Component Responsibilities

| Component | Responsibility | Key Location |
|-----------|----------------|--------------|
| `gateway` | Unified entry point, path routing, Actuator blocking | `gateway/nginx.conf` |
| `auth-service` | User identity, registration, OTP, JWT, RBAC, password reset | `services/auth-service/src/main/` |
| `ride-service` | Ride planning, waypoints, participants, TSP route optimization | `services/ride-service/src/main/` |
| `gps-service` | Ingests coordinates, nearby rider queries, off-route calculation | `services/gps-service/main.go` |
| `websocket-service` | High-frequency binary protobuf ingestion, SSE broadcast | `services/websocket-service/main.go` |
| `event-service` | Motorcycling events, discover nearby rides/rallies, RSVPs | `services/event-service/cmd/server/` |
| `chat-service` | Group ride messaging (in-memory state) | `services/chat-service/main.go` |
| `routing-service` | Road network route geometry via OSRM, geocoding via Photon | `services/routing-service/main.go` |
| `notification-service` | Kafka consumer for OTP and password reset email delivery | `services/notification-service/main.go` |
| `media-service` | Image/media upload proxy (currently mocked) | `services/media-service/main.go` |
| `ai-service` | Safety scoring heuristics and waypoint sorting | `services/ai-service/main.py` |
| `frontend` | Web dashboard, route management, MapLibre map explorer | `frontend/src/` |
| `mobile` | Mobile rider app with background GPS, live map, SOS | `mobile/lib/` |

## Pattern Overview

**Overall:** Polyglot Microservices with Event-Driven Communication and Database-per-Service Isolation.

**Key Characteristics:**

- **Hybrid Communication:** Synchronous HTTP REST for domain state changes (`auth`, `rides`, `events`); asynchronous Kafka streams for cross-service events and telemetry; Redis pub/sub for real-time live map broadcasts.
- **Protocol Optimization:** High-frequency GPS updates use Protocol Buffers (`proto/location.pb.go`) over WebSockets to reduce payload size over mobile cellular networks.
- **Geospatial Processing:** Uses PostGIS extensions in PostgreSQL combined with in-memory Redis `GEOADD`/`GEOSEARCH` for real-time low-latency radius queries.

## Layers

**Edge / Ingress Layer:**

- Nginx reverse proxy listening on port 80, routing to respective upstream container ports (`gateway/nginx.conf`).

**Service Layer:**

- Java Spring Boot services using Layered Architecture (`Controller` → `Service` → `Repository` → `Entity`).
- Go services: `event-service` uses Clean/Hexagonal Architecture (`domain/`, `application/`, `infrastructure/`, `interfaces/`); other Go services (`gps-service`, `chat-service`, `routing-service`, `websocket-service`) are structured as single-package flat daemons.

**Persistence Layer:**

- PostgreSQL logical databases per service (`DB/init-schemas.sql`).
- Redis distributed cache and geospatial index.

## Data Flow

### 1. User Registration & Verification

1. Client calls `POST /api/v1/auth/register` (`services/auth-service/src/main/java/com/ridersync/auth/controller/AuthController.java:27`).
2. `AuthService` validates uniqueness, hashes password, saves pending registration payload to Redis (`pending_user:{email}`) for 10 minutes.
3. Generates 6-digit OTP, hashes it, stores in `auth_schema.otp_tokens`, and writes `otp.requested` to `auth_schema.outbox_events` (`AuthService.java:73-82`).
4. `OutboxEventProcessor` sends message to Kafka topic `otp.requested` (`OutboxEventProcessor.java:42`).
5. `notification-service` consumes Kafka event and dispatches email via SMTP (`services/notification-service/main.go:74`).
6. Client posts OTP to `POST /api/v1/auth/verify-otp`. Upon verification, user record is committed to PostgreSQL, access token (JWT) and refresh token are returned (`AuthService.java:87-146`).

### 2. High-Frequency Live GPS Tracking

1. Mobile app captures GPS coordinates and serializes to binary Protobuf (`mobile/lib/services/api_service.dart:132`, `mobile/lib/proto/location.pb.dart`).
2. Sent via WebSocket to `services/websocket-service/ingest.go:38` (`/api/v1/ws/ingest`).
3. `websocket-service` validates JWT, verifies ride membership, and publishes update to Redis channel `ride:tracking:{ride_id}`.
4. Asynchronously produces telemetry message to Kafka topic `ride-telemetry`.
5. Listening web/mobile clients receive SSE event on `/ws/tracking?ride_id={id}` (`websocket-service/main.go:502`).
6. `gps-service` Kafka consumer reads `ride-telemetry` and indexes location into Redis `riders:geo` via `GeoAdd` (`services/gps-service/kafka.go:41`).

## Key Abstractions

- `SpatialGrid` (`services/gps-service/grid.go`): In-memory coarse spatial index dividing coordinates into 0.05-degree buckets for fast local lookups when Redis is unavailable.
- `Hub` (`services/websocket-service/main.go:58`): Manages local active SSE clients grouped by `ride_id` and coordinates with Redis Pub/Sub for cross-instance fanout.
- `OutboxEvent` (`services/auth-service/src/main/java/com/ridersync/auth/domain/OutboxEvent.java`): Transactional outbox entity ensuring atomic database persistence with eventual Kafka delivery.

## Entry Points

- Gateway: `http://localhost:80` (`gateway/nginx.conf`)
- Auth API: `/api/v1/auth/*`
- Rides API: `/api/v1/rides/*`
- GPS API: `/api/v1/gps/*`
- Real-Time Stream: `/ws/tracking` (SSE) & `/api/v1/ws/ingest` (WebSocket)
- Events API: `/api/v1/events/*`
- Routing & Geocoding: `/api/v1/routing/*`, `/api/v1/geocoding/*`
- Chat API: `/api/v1/chat/*`

## Architectural Constraints

- **Single Shared JWT Secret:** All microservices validate tokens symmetrically using HMAC-SHA256 with the same `JWT_SECRET`. Compromising one service or config leaks verification authority across the entire platform.
- **Threading Models:** Java services utilize Spring's thread-per-request Tomcat model with custom thread pools (`GraphHopperMatrixService`). Go services utilize lightweight goroutines. Python AI service runs under an asynchronous single-threaded event loop (`uvicorn`).
- **Distributed State:** `chat-service` maintains messages in process memory (`services/chat-service/main.go:33`), preventing multi-instance scaling and causing data loss on restarts.

## Anti-Patterns

### 1. Insecure Password Reset Token Leak

**What happens:** `AuthController.java:75-76` returns the newly generated password reset token directly in the HTTP JSON response body.
**Why it's wrong:** Anyone knowing an email address can request a reset and immediately take over the account without accessing the victim's email inbox.
**Do this instead:** Return only a generic confirmation message; send the reset token solely via the outbox email pipeline.

### 2. Public Read Access on Private Rides and Join Codes

**What happens:** `SecurityConfig.java:31` in `ride-service` allows unauthenticated access (`permitAll()`) to all `GET /api/v1/rides/**` endpoints, and `mapToRideResponse` serializes `joinCode` in the public JSON response.
**Why it's wrong:** Private group ride details, routes, waypoints, and join codes are exposed to anonymous scraping.
**Do this instead:** Require authentication for all ride endpoints; filter private rides unless the caller is a member/creator; never expose private join codes in public listings.

### 3. Missing JWT Expiration Check in Go Gin Middleware

**What happens:** `services/event-service/internal/interfaces/http/middleware/auth.go:28-78` parses HMAC signatures but never reads or validates the `exp` claim.
**Why it's wrong:** Expired tokens remain valid indefinitely on `event-service`.
**Do this instead:** Use standard `golang-jwt/jwt/v5` with full claim and expiration validation.

### 4. Mock Implementations in Production Path

**What happens:** `media-service` returns a hardcoded mock URL (`services/media-service/main.go:36`), `ai-service` sorts coordinates alphabetically (`services/ai-service/main.py:41`), and `UserEventConsumer.java:24` discards `user.created` events without persistence.
**Why it's wrong:** Critical business capabilities are non-functional placeholders masquerading as live microservices.
**Do this instead:** Implement actual S3 storage, real vehicle routing optimization, and local user shadow profile synchronization.

---

*Architecture analysis: 2026-09-21*
