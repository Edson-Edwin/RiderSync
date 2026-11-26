# Ride service

Run commands in `services/ride-service/` using JDK 21 and Maven. The Spring Boot code under `src/main/java/com/ridersync/rides/` separates HTTP controllers, ride operations, persistence, routing clients and event publication.

- Check ride visibility, accepted membership and the actor’s role for the specific operation. Keep public previews and invitation responses within their existing field boundaries. Treat joining, roll-call confirmation and sharing a location as separate user actions.
- For stop or route changes, preserve waypoint order, the saved route version and transaction behavior if routing fails. When changing location storage, cover out-of-order observations and repeated submissions.
- Add the next Flyway migration under `src/main/resources/db/migration/` for schema changes. For event-producing operations, keep the domain change and durable outbox record atomic and exercise retries.

Run `mvn -B -Dtest=RideServiceTest test` for fast service checks. For visibility or role changes run `mvn -B -Dtest=RideExposureIntegrationTest test` with Docker available for PostgreSQL. For routing transaction changes use `RideRoutingTransactionIntegrationTest`. Run `mvn -B verify` for full module coverage.
