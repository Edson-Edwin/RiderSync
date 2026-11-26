package com.ridersync.rental;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.Mockito.when;

class BookingTimeIntegrationTest extends AbstractIntegrationTest {
    private static final String BOOKINGS = "/api/v1/rent/bookings";
    // 23:50 in Kolkata. The first valid pickup is on the next local day.
    private static final Instant NOW = Instant.parse("2026-11-19T18:20:00Z");
    private static final Instant PICKUP = NOW.plus(Duration.ofMinutes(15));
    private static final String IST_PICKUP = "2026-11-20T00:05:00+05:30";
    private static final String RETURN = "2026-11-20T01:05:00+05:30";

    @Autowired private TestRestTemplate http;
    @Autowired private JdbcTemplate db;
    @Autowired private DataSource dataSource;
    @MockitoBean private Clock clock;

    private final AtomicReference<Instant> now = new AtomicReference<>(NOW);
    private final UUID owner = UUID.randomUUID();
    private final UUID renter = UUID.randomUUID();
    private final UUID listing = UUID.randomUUID();
    private final String key = UUID.randomUUID().toString();

    @BeforeEach void setUp() {
        when(clock.instant()).thenAnswer(invocation -> now.get());
        http.getRestTemplate().setRequestFactory(new JdkClientHttpRequestFactory());
        UUID agency = UUID.randomUUID();
        db.update("INSERT INTO rental_schema.agencies(id,owner_user_id,name) VALUES(?,?,'Rental time test')", agency, owner);
        db.update("""
                INSERT INTO rental_schema.rental_listings(id,motorcycle_id,owner_user_id,agency_id,listing_type,status,
                    has_rental_permission,make,model,year,location,daily_price)
                VALUES(?,?,?,?,'AGENCY','ACTIVE',true,'Honda','CB',2020,ST_MakePoint(76,9)::geography,500)
                """, listing, UUID.randomUUID(), owner, agency);
    }

    @Test void creationComparesAbsoluteInstantsAndPreservesExistingRetries() {
        for (String pickup : new String[]{"2026-11-18T23:50:00+05:30", "2026-11-19T23:40:00+05:30",
                NOW.toString(), "2026-11-20T00:04:59.999999+05:30"}) {
            var response = create(pickup, RETURN);
            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody()).containsEntry("field", "startTime");
            assertThat(response.getBody().get("message").toString()).contains("15 minutes");
        }
        for (String end : new String[]{PICKUP.toString(), PICKUP.minusSeconds(1).toString()}) {
            var invalidReturn = create(IST_PICKUP, end);
            assertThat(invalidReturn.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(invalidReturn.getBody()).containsEntry("field", "endTime");
        }
        assertThat(db.queryForObject("SELECT count(*) FROM rental_schema.bookings WHERE listing_id=?",
                Integer.class, listing)).isZero();

        String id = createAtBoundary();
        now.set(PICKUP.plusSeconds(30));
        var retry = create(IST_PICKUP, RETURN);
        assertThat(retry.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(retry.getBody()).containsEntry("id", id);
        assertThat(db.queryForObject("SELECT count(*) FROM rental_schema.outbox_events WHERE aggregate_id=? AND event_type='BOOKING_CREATED'",
                Integer.class, id)).isOne();
    }

    @Test void ownerCanConfirmUntilThePickupInstant() {
        String id = createAtBoundary();
        now.set(PICKUP.minusNanos(1000));
        assertThat(confirm(id).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertState(id, "CONFIRMED", 1);
    }

    @Test void waitingForAnotherWriterCannotConfirmAtOrAfterPickup() throws Exception {
        String id = createAtBoundary();
        try (var connection = dataSource.getConnection()) {
            connection.setAutoCommit(false);
            try (var lock = connection.prepareStatement("SELECT pg_backend_pid() FROM rental_schema.bookings WHERE id=? FOR UPDATE")) {
                lock.setObject(1, UUID.fromString(id));
                try (var acquired = lock.executeQuery()) {
                    assertThat(acquired.next()).isTrue();
                    int blocker = acquired.getInt(1);
                    var pending = CompletableFuture.supplyAsync(() -> confirm(id));
                    await().atMost(Duration.ofSeconds(10)).until(() -> db.queryForObject(
                            "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE ? = ANY(pg_blocking_pids(pid)))",
                            Boolean.class, blocker));
                    now.set(PICKUP);
                    connection.commit();
                    assertStale(pending.get(10, TimeUnit.SECONDS));
                }
            }
        }
        now.set(PICKUP.plusSeconds(60));
        assertStale(confirm(id));
        assertState(id, "PENDING", 0);
    }

    private void assertStale(ResponseEntity<Map> response) {
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody()).containsEntry("field", "startTime");
        assertThat(response.getBody().get("message").toString()).contains("new pickup time");
    }

    private void assertState(String id, String status, int events) {
        assertThat(db.queryForObject("SELECT status FROM rental_schema.bookings WHERE id=?", String.class,
                UUID.fromString(id))).isEqualTo(status);
        assertThat(db.queryForObject("SELECT count(*) FROM rental_schema.outbox_events WHERE aggregate_id=? AND event_type='BOOKING_STATUS_CHANGED'",
                Integer.class, id)).isEqualTo(events);
    }

    private String createAtBoundary() {
        var response = create(IST_PICKUP, RETURN);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).containsEntry("status", "PENDING");
        return response.getBody().get("id").toString();
    }

    private ResponseEntity<Map> create(String start, String end) {
        var body = Map.of("listingId", listing, "pricingUnit", "DAILY", "startTime", start, "endTime", end);
        HttpHeaders headers = headers(renter);
        headers.set("Idempotency-Key", key);
        return http.exchange(BOOKINGS, HttpMethod.POST, new HttpEntity<>(body, headers), Map.class);
    }

    private ResponseEntity<Map> confirm(String id) {
        return http.exchange(BOOKINGS + "/" + id + "/status?status=CONFIRMED", HttpMethod.PATCH,
                new HttpEntity<>(headers(owner)), Map.class);
    }

    private HttpHeaders headers(UUID user) {
        var secret = "test-jwt-secret-at-least-32-characters-long-for-testing".getBytes(StandardCharsets.UTF_8);
        var token = Jwts.builder().subject(user.toString()).claim("role", "ROLE_USER")
                .expiration(new java.util.Date(System.currentTimeMillis() + 60_000))
                .signWith(Keys.hmacShaKeyFor(secret)).compact();
        var headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setBearerAuth(token);
        return headers;
    }
}
