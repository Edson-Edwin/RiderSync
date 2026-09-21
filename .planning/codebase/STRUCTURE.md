---
last_mapped_commit: f4b3c69666d1f67cdb0418d71982b8b2eadeb162
last_mapped_at: 2026-09-21
---
# Codebase Structure

**Analysis Date:** 2026-09-21

## Directory Layout

```
ridersync/
├── .agents/                 # GSD core tools, workflows, skills, and references
├── DB/                      # Database initialization SQL scripts
│   └── init-schemas.sql     # Multi-database logical creation and PostGIS setup
├── docs/                    # Architecture diagrams and system design documentation
├── frontend/                # React 18 / Vite / Tailwind CSS web application
│   ├── src/                 # Web application components, context, and hooks
│   ├── package.json         # Frontend dependencies and scripts
│   └── vite.config.js       # Vite build configuration
├── gateway/                 # Nginx API Gateway reverse proxy
│   └── nginx.conf           # Upstream routing rules and port proxies
├── mobile/                  # Flutter cross-platform mobile application
│   ├── lib/                 # Dart application code (screens, services, models)
│   ├── test/                # Flutter unit and widget tests
│   └── pubspec.yaml         # Mobile dependencies and configuration
├── scripts/                 # Operational, maintenance, and test automation scripts
│   └── testing/             # Python integration test scripts
├── services/                # Backend microservices
│   ├── ai-service/          # Python FastAPI service for route/safety analytics
│   ├── auth-service/        # Java Spring Boot identity and authentication service
│   ├── chat-service/        # Go real-time group chat service
│   ├── event-service/       # Go Gin clean-architecture event management service
│   ├── gps-service/         # Go high-throughput GPS ingestion and geospatial index
│   ├── media-service/       # Go image and media asset upload service
│   ├── notification-service/# Go Kafka email dispatch service (SMTP)
│   ├── ride-service/        # Java Spring Boot ride and waypoint management
│   ├── routing-service/     # Go OSRM routing and Photon geocoding proxy
│   └── websocket-service/   # Go WebSocket/Protobuf ingestion and SSE broadcast
├── docker-compose.yml       # Local infrastructure and multi-service orchestration
└── go.work                  # Multi-module Go workspace definition
```

## Directory Purposes

**`gateway/`:**

- Purpose: Central entry point routing external requests to appropriate backend services.
- Key files: `gateway/nginx.conf`.

**`services/auth-service/`:**

- Purpose: User authentication, registration, OTP generation, token refresh, password reset, and user profile management.
- Contains: Spring Boot application (`src/main/java/com/ridersync/auth/`), Flyway migrations (`src/main/resources/db/migration/`).
- Key files: `SecurityConfig.java`, `AuthService.java`, `JwtTokenProvider.java`.

**`services/ride-service/`:**

- Purpose: Ride lifecycle, waypoints, participants, TSP route optimization using Jsprit.
- Contains: Spring Boot application (`src/main/java/com/ridersync/rides/`), Flyway migrations (`src/main/resources/db/migration/`).
- Key files: `RideService.java`, `RideController.java`, `JspritOptimizerService.java`.

**`services/gps-service/`:**

- Purpose: Ingestion of high-frequency GPS coordinates, nearby rider radius search, off-route detection.
- Contains: Standalone Go daemon with Redis and Kafka client integrations.
- Key files: `main.go`, `grid.go`, `cache.go`, `kafka.go`.

**`services/websocket-service/`:**

- Purpose: Binary Protocol Buffer WebSocket stream ingestion from mobile riders and real-time SSE broadcast.
- Key files: `main.go`, `ingest.go`, `proto/location.pb.go`.

**`services/event-service/`:**

- Purpose: Community motorcycle events, discovery, RSVPs, bookmarks, transactional outbox.
- Structure: Clean Architecture with `domain/`, `application/`, `infrastructure/`, `interfaces/`.
- Key files: `cmd/server/main.go`, `internal/interfaces/http/middleware/auth.go`.

**`frontend/`:**

- Purpose: Web client for ride tracking, route planning, event discovery, and administration.
- Key files: `frontend/src/App.jsx`, `frontend/src/api.js`, `frontend/src/context/AuthContext.jsx`.

**`mobile/`:**

- Purpose: Flutter mobile client with offline-first secure storage, live tracking, and navigation.
- Key files: `mobile/lib/main.dart`, `mobile/lib/services/api_service.dart`, `mobile/lib/core/network/api_client.dart`.

## Key File Locations

**Entry Points:**

- Gateway: `gateway/nginx.conf`
- Web Frontend: `frontend/src/main.jsx`
- Mobile Application: `mobile/lib/main.dart`
- Auth Service: `services/auth-service/src/main/java/com/ridersync/auth/AuthServiceApplication.java`
- Ride Service: `services/ride-service/src/main/java/com/ridersync/rides/RideServiceApplication.java`
- Event Service: `services/event-service/cmd/server/main.go`
- GPS Service: `services/gps-service/main.go`
- WebSocket Service: `services/websocket-service/main.go`
- Routing Service: `services/routing-service/main.go`
- AI Service: `services/ai-service/main.py`

**Configuration:**

- Multi-service: `docker-compose.yml`
- Spring Boot Auth: `services/auth-service/src/main/resources/application.yml`
- Spring Boot Rides: `services/ride-service/src/main/resources/application.yml`
- Go Workspace: `go.work`
- Frontend Bundler: `frontend/vite.config.js`

**Database Migrations:**

- Auth Service: `services/auth-service/src/main/resources/db/migration/V1__init_auth_schema.sql` through `V6`
- Ride Service: `services/ride-service/src/main/resources/db/migration/V1__init_rides_schema.sql` through `V5`
- Event Service: `services/event-service/migrations/001_initial_schema.up.sql`, `002_events_enhancement.up.sql`

## Naming Conventions

**Files:**

- Java: PascalCase (`RideController.java`, `JwtAuthenticationFilter.java`)
- Go: snake_case (`outbox_publisher.go`, `rsvp_handler.go`)
- React: PascalCase for components (`RideDetailsPane.jsx`), camelCase for hooks/utilities (`api.js`, `useLiveRiders.js`)
- Dart: snake_case (`api_client.dart`, `live_tracking_screen.dart`)

**Database Objects:**

- Schemas: `auth_schema`, `public`
- Tables: snake_case plural (`users`, `rides`, `ride_participants`, `waypoints`, `otp_tokens`)
- Columns: snake_case (`hashed_password`, `creator_id`, `scheduled_at`)

## Where to Add New Code

**New Backend Domain Service:**

- Directory: `services/<service-name>/`
- Register module in `go.work` (if Go) or root `pom.xml` (if Java).
- Register upstream in `gateway/nginx.conf`.
- Define container in `docker-compose.yml`.

**New REST API Endpoints:**

- Auth: `services/auth-service/src/main/java/com/ridersync/auth/controller/`
- Rides: `services/ride-service/src/main/java/com/ridersync/rides/controller/`
- Events: `services/event-service/internal/interfaces/http/handlers/`
- Add route mapping to `cmd/server/main.go` or Spring `SecurityConfig.java`.

**New Frontend View/Feature:**

- Components: `frontend/src/components/<feature>/`
- API client methods: `frontend/src/api.js`
- Routing: `frontend/src/App.jsx`

**New Mobile Screen/Feature:**

- Presentation: `mobile/lib/screens/` or `mobile/lib/features/<feature>/presentation/`
- State: `mobile/lib/features/<feature>/domain/`
- API integration: `mobile/lib/core/network/api_client.dart`

---

*Structure analysis: 2026-09-21*
