package com.ridersync.rental;

import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
class BookingReceiptMigrationTest {
    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>(
            DockerImageName.parse("postgis/postgis:15-3.3").asCompatibleSubstituteFor("postgres"))
            .withInitScript("rental-test-init.sql");

    @Test void preservesOlderBookingsWithoutAttributingNewPrivateTermsOrGuessingTransitionTimes() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var flyway = Flyway.configure().dataSource(source).schemas("rental_schema");
        flyway.target("13").load().migrate();
        var db = new JdbcTemplate(source);
        UUID owner = UUID.randomUUID(), agency = UUID.randomUUID(), listing = UUID.randomUUID(), id = UUID.randomUUID();
        db.update("INSERT INTO rental_schema.agencies(id,owner_user_id,name,address,contact_info) VALUES(?,?,'Original agency','Depot','Front desk')", agency, owner);
        db.update("""
                INSERT INTO rental_schema.rental_listings(id,owner_user_id,motorcycle_id,agency_id,listing_type,status,
                    bike_title,pickup_address,pickup_contact,pickup_instructions,rental_terms)
                VALUES(?,?,?,?,'AGENCY','INACTIVE','Booked bike','Private address','Private phone','Side door','New fee')
                """, listing, owner, UUID.randomUUID(), agency);
        db.update("""
                INSERT INTO rental_schema.bookings(id,listing_id,renter_user_id,rental_period,status,payment_status,
                    pricing_unit,unit_price,total_amount)
                VALUES(?,?,?,tstzrange('2025-08-01','2025-08-02','[)'),'CONFIRMED','UNPAID','DAILY',500,500)
                """, id, listing, UUID.randomUUID());

        flyway.target("14").load().migrate();
        var row = db.queryForMap("SELECT * FROM rental_schema.bookings WHERE id=?", id);
        assertThat(row).containsEntry("historical_details_available", false)
                .containsEntry("bike_title", "Booked bike").containsEntry("agency_name", "Original agency")
                .containsEntry("pickup_address", "Depot").containsEntry("pickup_contact", "Front desk")
                .containsEntry("pickup_instructions", null).containsEntry("rental_terms", null).containsEntry("renter_name", null);
        String history = "SELECT status,changed_at FROM rental_schema.booking_status_history WHERE booking_id=? ORDER BY id";
        assertThat(db.queryForMap(history,id)).containsEntry("status", "CONFIRMED").containsEntry("changed_at", null);

        // The account deletion coordinator also cancels bookings through SQL.
        db.update("UPDATE rental_schema.bookings SET status='CANCELLED' WHERE id=?", id);
        db.update("UPDATE rental_schema.bookings SET status='CANCELLED' WHERE id=?", id);
        var changes = db.queryForList(history,id);
        assertThat(changes).hasSize(2);
        assertThat(changes.get(1)).containsEntry("status", "CANCELLED");
        assertThat(changes.get(1).get("changed_at")).isNotNull();
    }
}
