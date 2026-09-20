---
last_mapped_commit: f4b3c69666d1f67cdb0418d71982b8b2eadeb162
last_mapped_at: 2026-09-21
---
# Testing Patterns

**Analysis Date:** 2026-09-21

## Test Framework

**Java Services:**

- Framework: JUnit 5 (Jupiter), Mockito, AssertJ, Spring Boot Test (`@SpringBootTest`, `@WebMvcTest`)
- Integration: Testcontainers for PostgreSQL / Redis (`services/auth-service/src/test/java/com/ridersync/auth/AbstractIntegrationTest.java`)
- Execution: `mvn test`

**Go Services:**

- Framework: Standard `testing` package with `testify` assertions
- Execution: `go test ./...`

**Web Frontend:**

- Framework: Vitest 4.1.10, `@testing-library/react`, `@testing-library/jest-dom`, jsdom
- Execution: `npm test` (`vitest run` in `frontend/package.json`)

**Mobile Client:**

- Framework: Flutter Test (`flutter_test` SDK)
- Execution: `flutter test`

**AI Service:**

- Framework: pytest 9.x (`services/ai-service/test_ai_service.py`)
- Execution: `pytest`

## Test File Organization

**Java:**

- Mirrored under `src/test/java/` per Maven standards:
  - `services/auth-service/src/test/java/com/ridersync/auth/AuthServiceE2ETest.java`
  - `services/auth-service/src/test/java/com/ridersync/auth/JwtTokenProviderTest.java`
  - `services/ride-service/src/test/java/com/ridersync/rides/controller/RideControllerTest.java`
  - `services/ride-service/src/test/java/com/ridersync/rides/service/RideServiceTest.java`

**Go:**

- Co-located `*_test.go` files:
  - `services/chat-service/main_test.go`
  - `services/gps-service/main_test.go`
  - `services/websocket-service/main_test.go`
  - `services/event-service/tests/concurrency_test.go`

**Frontend:**

- Co-located `__tests__/` subdirectories:
  - `frontend/src/__tests__/api.test.js`
  - `frontend/src/__tests__/TrackingAPI.test.js`
  - `frontend/src/components/__tests__/AuthModal.test.jsx`
  - `frontend/src/components/rides/__tests__/CreateRideForm.test.jsx`

**Mobile:**

- Dedicated `mobile/test/` directory:
  - `mobile/test/widget_test.dart`

## Test Structure

**JUnit 5 Spring Boot Example:**

```java
@ExtendWith(MockitoExtension.class)
class RideServiceTest {
    @Mock
    private RideRepository rideRepository;
    @InjectMocks
    private RideService rideService;

    @Test
    void testCreateRide() {
        // Given
        UUID userId = UUID.randomUUID();
        // When
        RideDto.RideResponse response = rideService.createRide(userId, request);
        // Then
        assertThat(response).isNotNull();
    }
}
```

**Go Unit Test Example (`services/gps-service/main_test.go`):**

```go
func TestSpatialGrid(t *testing.T) {
    grid := newSpatialGrid()
    update := LocationUpdate{UserID: "user1", Latitude: 12.9716, Longitude: 77.5946}
    grid.Set(update.UserID, update, 0, 0, false)

    nearby := grid.GetNearby(12.9716, 77.5946, 5.0)
    if len(nearby) != 1 {
        t.Fatalf("expected 1 rider, got %d", len(nearby))
    }
}
```

## Mocking

- Java: Mockito (`@Mock`, `@InjectMocks`, `when(...).thenReturn(...)`)
- Go: Minimal mocking interfaces; integration tests rely on live local Redis/Kafka or conditional skips when unreachable.
- Frontend: Vitest `vi.mock(...)` and `vi.fn()` for API clients and DOM observers.

## Coverage & Gaps

**Current Test Coverage State:**

- Unit and integration tests exist for: `auth-service`, `ride-service`, `gps-service`, `event-service`, `chat-service`, `websocket-service`, `frontend`, `ai-service`.
- Critical Coverage Gaps (Zero Tests):
  - `services/routing-service` (0 tests) — OSRM fallback, Photon geocoding, and JWT guest bypass have no tests.
  - `services/notification-service` (0 tests) — SMTP dispatch, DLQ handling, and retry backoff have no automated tests.
  - `services/media-service` (0 tests) — Upload mock endpoint has no tests.
  - `mobile/` — Contains only 1 default template smoke test (`widget_test.dart`); zero unit tests for Riverpod providers, offline storage, or API clients.

---

*Testing analysis: 2026-09-21*
