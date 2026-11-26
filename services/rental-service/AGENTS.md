# Rental service

Work in `services/rental-service/` with JDK 21 and Maven. Start booking changes in `src/main/java/com/ridersync/rental/service/BookingService.java`. Review the request and response DTOs, repository queries and owner-facing views together.

- Validate the renter, listing and agency ownership for each operation. Cover two different owners and renters when changing who can see a listing, booking or pickup receipt.
- Preserve price precision and the quoted billing unit. Keep booking state and payment state independent. Owner confirmation, pickup, return and cancellation alter reservation state. Recording money received requires payment evidence.
- Keep booking retries scoped to the renter and idempotency key. Check availability and write the booking within the locking transaction. Exercise overlapping requests, adjacent time slots, duplicate retries and conflicting payloads when changing inventory.
- Add schema changes as new Flyway migrations in `src/main/resources/db/migration/`. Check existing bookings as well as newly created records when adding receipt fields.

Run `mvn -B -Dtest=BookingPricingTest test` for isolated pricing tests. Run `mvn -B -Dtest=BookingRetryIntegrationTest test` for persistence and retry behavior with Docker available for PostGIS. Use `mvn -B verify` for the module suite.
