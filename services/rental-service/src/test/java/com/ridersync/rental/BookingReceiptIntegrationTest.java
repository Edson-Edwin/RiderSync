package com.ridersync.rental;

import com.fasterxml.jackson.databind.JsonNode;
import com.ridersync.rental.domain.BookingStatus;
import com.ridersync.rental.service.BookingService;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.assertj.core.api.Assertions.assertThat;

class BookingReceiptIntegrationTest extends AbstractIntegrationTest {
    @Autowired private JdbcTemplate db;
    @Autowired private TestRestTemplate http;
    @Autowired private BookingService bookings;
    private static final String ROOT = "/api/v1/rent";
    private final UUID owner = UUID.randomUUID(), renter = UUID.randomUUID(), stranger = UUID.randomUUID();
    private final UUID agency = UUID.randomUUID(), listing = UUID.randomUUID();
    private final Instant start = Instant.now().plus(2, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);

    @BeforeEach void seed() {
        db.update("""
                INSERT INTO rental_schema.agencies(id,owner_user_id,name,address,contact_info)
                VALUES(?,?,'Coastal Moto','Harbour Road','Depot counter')
                """, agency, owner);
        db.update("""
                INSERT INTO rental_schema.rental_listings(id,motorcycle_id,owner_user_id,agency_id,listing_type,status,
                  has_rental_permission,make,model,year,location,daily_price,pickup_address,pickup_instructions,pickup_contact,rental_terms)
                VALUES(?,?,?,?,'AGENCY','ACTIVE',true,'Honda','CB350',2025,ST_MakePoint(76,9)::geography,900,
                    'Jetty Gate 2','Ask for Anu','desk@example.test','Helmet included')
                """, listing, UUID.randomUUID(), owner, agency);
    }

    @Test void participantsCanRetrieveTheOriginalPickupAgreementAndWholeStateHistory() {
        var result = create("  Nila P.  ");
        assertThat(result.getStatusCode()).isEqualTo(HttpStatus.OK);
        var created = result.getBody();
        UUID id = UUID.fromString(created.path("id").asText());
        assertThat(created.path("bikeTitle").asText()).isEqualTo("Honda CB350");
        assertThat(created.path("historicalDetailsAvailable").asBoolean()).isTrue();
        assertThat(created.path("pickupContact").asText()).isEqualTo("desk@example.test");
        assertThat(created.path("renterName").asText()).isEqualTo("Nila P.");
        assertThat(created.path("canCancel").asBoolean()).isTrue();
        assertThat(create("Other rider").getStatusCode()).isEqualTo(HttpStatus.CONFLICT);

        db.update("UPDATE rental_schema.rental_listings SET bike_title='Changed',pickup_contact='new',pickup_instructions='new',rental_terms='new' WHERE id=?", listing);
        db.update("UPDATE rental_schema.agencies SET name='Different company' WHERE id=?", agency);
        assertThat(get("/bookings/me", renter).getBody().get(0).path("pickupAddress").asText()).isEqualTo("Jetty Gate 2");
        var ownerSummary = get("/owner/bookings", owner).getBody().get(0);
        assertThat(ownerSummary.path("renterName").asText()).isEqualTo("Nila P.");
        assertThat(ownerSummary.path("bikeTitle").asText()).isEqualTo("Honda CB350");
        assertThat(get("/owner/bookings", stranger).getBody()).isEmpty();
        String detail = "/bookings/" + id;
        assertThat(get(detail, stranger).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(get(detail, null).getStatusCode().is4xxClientError()).isTrue();

        bookings.updateBookingStatus(id, owner, BookingStatus.CONFIRMED);
        bookings.updateBookingStatus(id, renter, BookingStatus.CANCELLED);
        for (UUID actor : new UUID[]{renter, owner}) {
            var receipt = get(detail, actor).getBody();
            assertThat(receipt.path("agencyName").asText()).isEqualTo("Coastal Moto");
            assertThat(receipt.path("pickupInstructions").asText()).isEqualTo("Ask for Anu");
            assertThat(receipt.path("rentalTerms").asText()).isEqualTo("Helmet included");
            assertThat(receipt.path("canCancel").asBoolean()).isFalse();
            assertThat(receipt.path("statusHistory")).extracting(entry -> entry.path("status").asText())
                    .containsExactly("PENDING", "CONFIRMED", "CANCELLED");
            receipt.path("statusHistory").forEach(entry -> assertThat(Instant.parse(entry.path("changedAt").asText())).isBefore(start));
        }
    }

    @Test void fallbackUsesTheDepotAndRejectsInvalidPickupNamesWithoutAReservation() {
        db.update("UPDATE rental_schema.rental_listings SET pickup_contact=NULL, pickup_address=NULL WHERE id=?", listing);
        assertThat(create("Nila\nN.").getBody().path("field").asText()).isEqualTo("renterName");
        assertThat(create("n".repeat(121)).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        var booking = create("").getBody();
        assertThat(booking.path("pickupAddress").asText()).isEqualTo("Harbour Road");
        assertThat(booking.path("pickupContact").asText()).isEqualTo("Depot counter");
        assertThat(booking.path("renterName").isNull()).isTrue();
    }

    private ResponseEntity<JsonNode> get(String path, UUID caller) {
        return http.exchange(ROOT + path, HttpMethod.GET, new HttpEntity<>(headers(caller)), JsonNode.class);
    }

    private ResponseEntity<JsonNode> create(String name) {
        var headers = headers(renter);
        headers.set("Idempotency-Key", listing.toString());
        var body = Map.of("listingId", listing.toString(), "pricingUnit", "DAILY", "renterName", name,
                "startTime", start.toString(), "endTime", start.plus(1, ChronoUnit.DAYS).toString());
        return http.postForEntity(ROOT + "/bookings", new HttpEntity<>(body, headers), JsonNode.class);
    }

    private HttpHeaders headers(UUID actor) {
        var headers = new HttpHeaders();
        if (actor != null) {
            var secret = "test-jwt-secret-at-least-32-characters-long-for-testing".getBytes(StandardCharsets.UTF_8);
            headers.setBearerAuth(Jwts.builder().subject(actor.toString()).claim("role", "ROLE_USER")
                    .expiration(new java.util.Date(System.currentTimeMillis() + 60_000))
                    .signWith(Keys.hmacShaKeyFor(secret)).compact());
        }
        return headers;
    }
}
