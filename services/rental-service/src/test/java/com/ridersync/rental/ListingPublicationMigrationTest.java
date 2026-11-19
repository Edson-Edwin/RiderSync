package com.ridersync.rental;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import static org.assertj.core.api.Assertions.*;

class ListingPublicationMigrationTest extends AbstractIntegrationTest {
    @Autowired JdbcTemplate db;

    @Test @Transactional
    void withdrawsInvalidInventoryRetainsBookingsAndBlocksOldWriters() throws Exception {
        db.execute("ALTER TABLE rental_schema.rental_listings DROP CONSTRAINT publishable_active_listing");
        db.execute("DROP FUNCTION rental_schema.listing_is_publishable(rental_schema.rental_listings)");
        UUID owner = UUID.randomUUID(), agency = UUID.randomUUID();
        UUID valid = UUID.randomUUID(), invalid = UUID.randomUUID(), booking = UUID.randomUUID();
        db.update("INSERT INTO rental_schema.agencies(id,owner_user_id,name) VALUES(?,?,'Legacy fleet')", agency, owner);
        final String insert = """
                INSERT INTO rental_schema.rental_listings(id,motorcycle_id,owner_user_id,agency_id,listing_type,status,
                make,model,year,location,daily_price,has_rental_permission) VALUES(?,?,?,?,'AGENCY','ACTIVE',
                ?,'Bullet',1965,ST_SetSRID(ST_MakePoint(0,0),4326)::geography,500,true)
                """;
        db.update(insert, valid, UUID.randomUUID(), owner, agency, "Royal Enfield");
        db.update(insert, invalid, UUID.randomUUID(), owner, agency, "\u00a0\u3000");
        db.update("""
                INSERT INTO rental_schema.bookings(id,listing_id,renter_user_id,rental_period,status,payment_status,
                pricing_unit,unit_price,total_amount) VALUES(?,?,?,tstzrange(now(),now()+interval '1 day'),
                'COMPLETED','PAID','DAILY',500,500)
                """, booking, invalid, UUID.randomUUID());

        db.execute(new ClassPathResource("db/migration/V10__withdraw_incomplete_rental_listings.sql")
                .getContentAsString(StandardCharsets.UTF_8));
        assertThat(db.queryForObject("SELECT status FROM rental_schema.rental_listings WHERE id=?", String.class, valid)).isEqualTo("ACTIVE");
        assertThat(db.queryForObject("SELECT status FROM rental_schema.rental_listings WHERE id=?", String.class, invalid)).isEqualTo("INACTIVE");
        assertThat(db.queryForObject("SELECT listing_id FROM rental_schema.bookings WHERE id=?", UUID.class, booking)).isEqualTo(invalid);
        assertThatThrownBy(() -> db.update("UPDATE rental_schema.rental_listings SET status='ACTIVE' WHERE id=?", invalid))
                .isInstanceOf(DataIntegrityViolationException.class);
    }
}
