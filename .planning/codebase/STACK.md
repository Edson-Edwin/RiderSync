---
last_mapped_commit: f4b3c69666d1f67cdb0418d71982b8b2eadeb162
last_mapped_at: 2026-09-21
---
# Technology Stack

**Analysis Date:** 2026-09-21

## Languages

**Primary:**

- Java 21 (`services/auth-service/pom.xml`, `services/ride-service/pom.xml`) — Enterprise backend domain services
- Go 1.26 (`go.work`, `services/event-service/`, `services/gps-service/`, `services/websocket-service/`, `services/routing-service/`, `services/chat-service/`, `services/notification-service/`, `services/media-service/`) — High-concurrency telemetry, messaging, event streaming
- Dart 3.x (`mobile/pubspec.yaml`) — Cross-platform mobile application
- JavaScript / JSX (`frontend/package.json`) — Single-page web dashboard and admin UI
- Python 3.11+ (`services/ai-service/requirements.txt`) — AI heuristics and route safety analytics

**Secondary:**

- SQL (PostgreSQL 15 / PostGIS 3.3) — Relational and spatial data persistence (`DB/init-schemas.sql`, Flyway migrations)
- Protocol Buffers (`services/websocket-service/proto/location.pb.go`, `mobile/lib/proto/location.pb.dart`) — Binary telemetry wire format

## Runtime

**Environment:**

- Multi-container distributed microservices orchestrated via Docker Compose (`docker-compose.yml`)
- OpenJDK 21 Temurin / Alpine container runtime for Java services
- Go compiled ELF binaries in scratch/alpine containers
- Python 3.11 with Uvicorn ASGI server
- Node.js 20+ with Vite dev server and Nginx production web server

**Package Managers:**

- Maven (`pom.xml`) — `auth-service`, `ride-service`
- Go Modules (`go.mod`, `go.work`) — 7 Go services
- npm (`package.json`, `package-lock.json`) — `frontend`
- Flutter Pub (`pubspec.yaml`, `pubspec.lock`) — `mobile`
- pip (`requirements.txt`) — `ai-service`
- Lockfiles: present for Node (`package-lock.json`), Flutter (`pubspec.lock`), Go (`go.work.sum`)

## Frameworks

**Core:**

- Spring Boot 3.2.5 (`services/auth-service/pom.xml`, `services/ride-service/pom.xml`) — Spring Web, Spring Security 6, Spring Data JPA, Spring Data Redis, Spring Kafka
- Gin (`services/event-service/go.mod`) — High-performance HTTP web framework for event service
- Gorilla WebSocket & standard `net/http` (`services/websocket-service/`, `services/gps-service/`) — Real-time telemetry ingestion and streaming
- FastAPI 0.111.0 (`services/ai-service/requirements.txt`) — ASGI REST API framework
- React 18.2.0 with React Router 7 (`frontend/package.json`) — Web client
- Flutter with Riverpod 2.4.9 (`mobile/pubspec.yaml`) — Mobile client state management

**Testing:**

- JUnit 5, Mockito, Testcontainers (`services/auth-service/pom.xml`)
- Go `testing` package, testify (`services/gps-service/main_test.go`, `services/chat-service/main_test.go`)
- Vitest 4.1.10, React Testing Library (`frontend/package.json`)
- Flutter Test (`mobile/pubspec.yaml`)
- pytest 9.x (`services/ai-service/test_ai_service.py`)

**Build/Dev:**

- Vite 5.0.8 & Tailwind CSS v4 (`frontend/vite.config.js`)
- Maven Compiler Plugin 3.11 (`pom.xml`)
- Docker & Docker Compose (`docker-compose.yml`)
- Nginx 1.25 Alpine (`gateway/nginx.conf`, `frontend/nginx.conf`)

## Key Dependencies

**Critical:**

- `io.jsonwebtoken:jjwt-api:0.12.5` (`services/auth-service/pom.xml`, `services/ride-service/pom.xml`) — JWT token minting and signature verification
- `github.com/golang-jwt/jwt/v5` (`services/websocket-service/go.mod`) — Go JWT parsing
- `github.com/segmentio/kafka-go` (`services/gps-service/go.mod`, `services/websocket-service/go.mod`, `services/notification-service/`) — High-throughput Kafka consumption and production
- `github.com/confluentinc/confluent-kafka-go/v2` (`services/event-service/go.mod`) — C-based librdkafka outbox publishing
- `github.com/redis/go-redis/v9` (`services/gps-service/go.mod`, `services/websocket-service/go.mod`) — Redis geo-indexing and pub/sub
- `com.graphhopper:jsprit-core:1.8` (`services/ride-service/pom.xml`) — Vehicle Routing Problem (VRP/TSP) optimization engine
- `maplibre-gl:3.6.0` (`frontend/package.json`) & `maplibre_gl:0.27.1` (`mobile/pubspec.yaml`) — Vector tile geospatial mapping
- `@tanstack/react-query:5.101.4` (`frontend/package.json`) — Asynchronous state management and caching

**Infrastructure:**

- `org.postgresql:postgresql:42.6.2` — PostgreSQL JDBC driver
- `org.flywaydb:flyway-core` — Database migration management for Java services
- `github.com/jackc/pgx/v5` — PostgreSQL connection pool for Go event-service

## Configuration

**Environment:**

- Local configuration driven by `.env` (derived from `.env.example`), mapped into `docker-compose.yml`
- Spring YAML profiles (`services/auth-service/src/main/resources/application.yml`, `services/ride-service/src/main/resources/application.yml`)
- Go runtime environment variable inspection (`os.Getenv`)

**Build:**

- `frontend/vite.config.js` — Vite bundler configuration
- `mobile/analysis_options.yaml` — Dart analyzer rules
- `go.work` — Multi-module Go workspace coordination

## Platform Requirements

**Development:**

- Docker & Docker Compose v2
- Java 21 JDK, Go 1.22+, Node.js 20+, Python 3.11+, Flutter 3.20+
- Minimum 8 GB RAM recommended for multi-service stack

**Production:**

- Linux container runtime (Kubernetes / ECS / Nomad)
- Managed PostgreSQL with PostGIS extension enabled
- Managed Redis Cluster (v7+)
- Managed Apache Kafka Cluster (v3.5+)

---

*Stack analysis: 2026-09-21*
