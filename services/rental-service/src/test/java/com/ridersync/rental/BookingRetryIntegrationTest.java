package com.ridersync.rental;

import com.fasterxml.jackson.databind.JsonNode;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAccessor;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

class BookingRetryIntegrationTest extends AbstractIntegrationTest {
    @Autowired private TestRestTemplate http;
    @Autowired private JdbcTemplate db;
    private final UUID owner = UUID.randomUUID();
    private final UUID renter = UUID.randomUUID();
    private final UUID agency = UUID.randomUUID();
    private final UUID listing = UUID.randomUUID();
    private final String key = UUID.randomUUID().toString();
    private final Instant pickup = Instant.now().plus(2, ChronoUnit.DAYS)
            .truncatedTo(ChronoUnit.SECONDS).plusNanos(123456000);
    private final Instant dropoff = pickup.plus(1, ChronoUnit.DAYS);

    @BeforeEach void seed() {
        db.update("INSERT INTO rental_schema.agencies(id,owner_user_id,name) VALUES(?,?,'Rental retry test')", agency, owner);
        addBike(listing);
    }

    private void addBike(UUID id) {
        db.update("""
                INSERT INTO rental_schema.rental_listings(id,motorcycle_id,owner_user_id,agency_id,listing_type,status,
                    has_rental_permission,make,model,year,location,daily_price,hourly_price)
                VALUES(?,?,?,?,'AGENCY','ACTIVE',true,'Honda','CB',2025,ST_MakePoint(76,9)::geography,500,100)
                """, id, UUID.randomUUID(), owner, agency);
    }

    @Test void sameKeyReplaysEquivalentInstantsAndConflictsOnEachChangedField() {
        var original = request(listing, pickup, dropoff, "DAILY");
        String id = bookingId(create(renter, original));
        ZoneOffset india = ZoneOffset.ofHoursMinutes(5, 30);
        var equivalent = request(listing, pickup.atOffset(india), dropoff.atOffset(india), "DAILY");
        assertThat(bookingId(create(renter, equivalent))).isEqualTo(id);

        var otherBike = UUID.randomUUID();
        addBike(otherBike);
        for (var changed : List.of(request(otherBike, pickup, dropoff, "DAILY"),
                request(listing, pickup.plusNanos(1000), dropoff, "DAILY"),
                request(listing, pickup, dropoff.plusNanos(1000), "DAILY"),
                request(listing, pickup, dropoff, "HOURLY"))) {
            assertKeyConflict(create(renter, changed));
        }
        var retry = create(renter, original);
        assertThat(bookingId(retry)).isEqualTo(id);
        assertThat(Instant.parse(retry.getBody().path("startTime").asText())).isEqualTo(pickup);
        assertThat(Instant.parse(retry.getBody().path("endTime").asText())).isEqualTo(dropoff);
        assertSingleBookingAndEvent();
    }

    @Test void migratedReservationStillReplaysAtDatabasePrecisionAfterPickup() {
        UUID id = UUID.randomUUID();
        var start = OffsetDateTime.parse("2025-10-01T10:00:00.123456+05:30");
        var end = start.plusHours(4);
        // The earlier service persisted the reservation and key, with microsecond range bounds.
        db.update("""
                INSERT INTO rental_schema.bookings(id,listing_id,renter_user_id,rental_period,status,payment_status,
                    pricing_unit,unit_price,total_amount,idempotency_key)
                VALUES(?,?,?,tstzrange(?,?,'[)'),'COMPLETED','UNPAID','HOURLY',100,400,?)
                """, id, listing, renter, start, end, key);
        var replay = create(renter, request(listing, start.plusNanos(123), end.plusNanos(123), "HOURLY"));
        assertThat(bookingId(replay)).isEqualTo(id.toString());
        assertThat(replay.getBody().path("status").asText()).isEqualTo("COMPLETED");
        assertKeyConflict(create(renter, request(listing, start, end.plusSeconds(1), "HOURLY")));
        assertThat(db.queryForObject("SELECT count(*) FROM rental_schema.outbox_events WHERE aggregate_id=?",
                Integer.class, id.toString())).isZero();
    }

    @Test void differentRentersCanUseTheSameKeyIndependently() {
        UUID other = UUID.randomUUID();
        var first = request(listing, pickup, dropoff, "DAILY");
        var second = request(listing, dropoff, dropoff.plus(1, ChronoUnit.DAYS), "DAILY");
        String firstId = bookingId(create(renter, first));
        var unavailable = create(other, first);
        assertThat(unavailable.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(unavailable.getBody().has("id")).isFalse();
        var otherBooking = create(other, second);
        String secondId = bookingId(otherBooking);
        assertThat(secondId).isNotEqualTo(firstId);
        assertThat(otherBooking.getBody().path("renterUserId").asText()).isEqualTo(other.toString());
        assertThat(bookingId(create(renter, first))).isEqualTo(firstId);
        assertThat(bookingId(create(other, second))).isEqualTo(secondId);
    }

    @ParameterizedTest @ValueSource(booleans = {false, true})
    void simultaneousRequestsCreateExactlyOneBookingAndOneEvent(boolean changePeriod) throws Exception {
        var first = request(listing, pickup, dropoff, "DAILY");
        // Disjoint periods ensure a conflict can only come from the reused key.
        var second = changePeriod ? request(listing, dropoff, dropoff.plus(1, ChronoUnit.DAYS), "DAILY") : first;
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var futures = List.of(first, second).stream().map(body -> pool.submit(() -> {
                ready.countDown();
                assertThat(start.await(10, TimeUnit.SECONDS)).isTrue();
                return create(renter, body);
            })).toList();
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            var left = futures.get(0).get(20, TimeUnit.SECONDS);
            var right = futures.get(1).get(20, TimeUnit.SECONDS);
            if (changePeriod) {
                boolean firstWon = left.getStatusCode() == HttpStatus.OK;
                String id = bookingId(firstWon ? left : right);
                assertKeyConflict(firstWon ? right : left);
                assertThat(bookingId(create(renter, firstWon ? first : second))).isEqualTo(id);
            } else {
                assertThat(bookingId(left)).isEqualTo(bookingId(right));
            }
        }
        assertSingleBookingAndEvent();
    }

    private void assertSingleBookingAndEvent() {
        assertThat(db.queryForObject("SELECT count(*) FROM rental_schema.bookings WHERE renter_user_id=? AND idempotency_key=?",
                Integer.class, renter, key)).isOne();
        assertThat(db.queryForObject("""
                SELECT count(*) FROM rental_schema.outbox_events e JOIN rental_schema.bookings b ON e.aggregate_id=b.id::text
                WHERE b.renter_user_id=? AND b.idempotency_key=? AND e.event_type='BOOKING_CREATED'
                """, Integer.class, renter, key)).isOne();
    }

    private void assertKeyConflict(ResponseEntity<JsonNode> response) {
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody().path("field").asText()).isEqualTo("idempotencyKey");
        assertThat(response.getBody().has("id")).isFalse();
    }

    private String bookingId(ResponseEntity<JsonNode> response) {
        assertThat(response.getStatusCode()).as("body: %s", response.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody().path("id").asText()).isNotBlank();
        return response.getBody().get("id").asText();
    }

    private Map<String, String> request(UUID bike, TemporalAccessor start,
                                        TemporalAccessor end, String unit) {
        return Map.of("listingId", bike.toString(), "startTime", start.toString(), "endTime", end.toString(), "pricingUnit", unit);
    }

    private ResponseEntity<JsonNode> create(UUID actor, Map<String, String> body) {
        var headers = new HttpHeaders();
        var secret = "test-jwt-secret-at-least-32-characters-long-for-testing".getBytes(StandardCharsets.UTF_8);
        headers.setBearerAuth(Jwts.builder().subject(actor.toString()).claim("role", "ROLE_USER")
                .expiration(new java.util.Date(System.currentTimeMillis() + 60_000))
                .signWith(Keys.hmacShaKeyFor(secret)).compact());
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Idempotency-Key", key);
        return http.postForEntity("/api/v1/rent/bookings", new HttpEntity<>(body, headers), JsonNode.class);
    }
}
