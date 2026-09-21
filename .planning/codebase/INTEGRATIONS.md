---
last_mapped_commit: f4b3c69666d1f67cdb0418d71982b8b2eadeb162
last_mapped_at: 2026-09-21
---
# External Integrations

**Analysis Date:** 2026-09-21

## APIs & External Services

**Routing & Turn-by-Turn Engines:**

- GraphHopper (`services/ride-service/src/main/java/com/ridersync/rides/client/GraphHopperClient.java`)
  - Target URL: Configured via `GRAPHHOPPER_URL` (default: `http://graphhopper:8989`)
  - Purpose: Multi-waypoint matrix distance calculation and route duration estimation
  - Status: Upstream container missing from `docker-compose.yml`; fails over to straight-line Haversine fallback
- Project OSRM (`services/routing-service/main.go:411`)
  - Target URL: `http://router.project-osrm.org/route/v1/...`
  - Purpose: Road network route calculation and step-by-step turn maneuvers
  - Status: Public unauthenticated endpoint subject to public server rate limits and outages

**Geocoding & Location Search:**

- Komoot Photon API (`services/routing-service/main.go:618,729`)
  - Target URLs: `https://photon.komoot.io/api/?q=...` and `https://photon.komoot.io/reverse?lat=...`
  - Purpose: Forward and reverse address geocoding for waypoint placement
  - Status: Public third-party service; cached in Redis for 7 days

**Email Delivery / SMTP:**

- SMTP Mail Relay (`services/notification-service/main.go:178`)
  - Config: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`
  - Purpose: Asynchronous delivery of 6-digit OTP verification codes and password reset tokens
  - Client: Go standard library `net/smtp`

## Data Storage

**Databases:**

- PostgreSQL 15 + PostGIS 3.3 (`docker-compose.yml:2-20`)
  - Logical Database-per-Service Isolation (`DB/init-schemas.sql`):
    - `auth_db`: User accounts, credentials, emergency contacts, motorcycles, outbox events, refresh tokens, OTP tokens
    - `ride_db`: Rides, waypoints, participants, location snapshots
    - `event_db`: Motorcycle community events, RSVPs, bookmarks, event outbox
    - `tracking_db`: PostGIS-enabled geospatial tracking database
  - Client drivers: PostgreSQL JDBC Driver (`auth-service`, `ride-service`), `pgxpool/v5` (`event-service`)

**Caching & Spatial Indices:**

- Redis 7 Alpine (`docker-compose.yml:41-52`)
  - Port: `6379`
  - Uses:
    - Geospatial Index (`riders:geo` via `GEOADD` and `GEOSEARCH` in `services/gps-service/main.go`)
    - Real-Time Pub/Sub (`ride:tracking:{ride_id}` in `services/websocket-service/main.go`)
    - Token Revocation Blacklist (`services/auth-service/src/main/java/com/ridersync/auth/service/TokenBlacklistService.java`)
    - Sliding-Window Rate Limiting (`services/auth-service/src/main/java/com/ridersync/auth/security/RateLimitFilter.java`)
    - Distance Matrix & Geocoding Cache (`services/ride-service/`, `services/routing-service/`)
    - Pending User Registrations (`pending_user:{email}`)

**File Storage:**

- Mock media endpoint (`services/media-service/main.go:36`)
  - Target: Hardcoded mock URL `https://cdn.ridersync.com/assets/mock_image.png`
  - Production gap: No AWS S3, Cloudflare R2, MinIO, or Google Cloud Storage client implemented

## Authentication & Identity

**Auth Provider:**

- Custom JWT Authentication Authority (`services/auth-service/`)
  - Algorithm: HMAC-SHA256
  - Token lifetime: 10 minutes (`jwt.expiration-ms: 600000`)
  - Refresh tokens: Stored in PostgreSQL `auth_schema.refresh_tokens`, 30-day validity, rotated upon refresh
  - Token blacklisting: Redis-backed blacklist with remaining token TTL expiration
  - Cross-service validation: Symmetric pre-shared secret (`JWT_SECRET`) across Java Spring, Go, and Gin middleware

## Event Streaming & Message Bus

**Apache Kafka 7.5.0 + Zookeeper:**

- Port: `9092` (internal: `29092`)
- Topics:
  - `user.created`: Emitted by `auth-service`, subscribed by `ride-service`
  - `ride.events`: Emitted by `ride-service`, subscribed by `chat-service`
  - `ride-telemetry`: Emitted by `websocket-service`, subscribed by `gps-service`
  - `otp.requested`: Emitted by `auth-service`, subscribed by `notification-service`
  - `password.reset.requested`: Emitted by `auth-service`, subscribed by `notification-service`
  - `route_calculated_events`: Emitted by `routing-service`
  - `events.integration`: Emitted by `event-service` outbox publisher
  - `notification.dlq`: Dead Letter Queue for notification failures

## Monitoring & Observability

**Error Tracking:**

- None implemented (No Sentry, Rollbar, or Datadog SDKs detected)

**Logs & Metrics:**

- Java: SLF4J / Logback structured logging
- Go: Uber Zap in `event-service`, standard `log` in other Go services
- Internal Prometheus/Metrics endpoints: Custom `/api/v1/metrics` in `routing-service/main.go:135`

## CI/CD & Deployment

**Hosting:**

- Docker Compose local deployment orchestration (`docker-compose.yml`)
- Frontend Vercel configuration (`frontend/vercel.json`)
- Reverse Proxy: Nginx container gateway routing port 80 to internal upstream ports

**CI Pipeline:**

- Design document present in `CI-CD.md`, but zero automated workflow files currently implemented under `.github/workflows/`

## Environment Configuration

**Required Environment Variables:**

- `JWT_SECRET`: Shared secret for token minting and signature validation
- `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`: Database credentials
- `KAFKA_BOOTSTRAP_SERVERS` / `KAFKA_BROKER`: Kafka broker addresses
- `REDIS_ADDR` / `REDIS_URL`: Redis connection endpoints
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `FROM_EMAIL`: Mail relay configuration
- `GRAPHHOPPER_URL`: Upstream routing engine endpoint

---

*Integration audit: 2026-09-21*
