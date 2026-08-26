package com.ridersync.rental;

import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.service.RentalListingService;
import jakarta.persistence.EntityManager;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import static org.assertj.core.api.Assertions.assertThat;

class ListingDocumentMigrationTest extends AbstractIntegrationTest {
    @Autowired JdbcTemplate db;
    @Autowired RentalListingService listings;
    @Autowired EntityManager entityManager;

    @Test @Transactional
    void flagsUncertainLegacyListingsWithoutChangingDeclarationsOrVisibility() throws Exception {
        db.execute("ALTER TABLE rental_schema.rental_listings DROP COLUMN document_review_required");
        UUID owner = UUID.randomUUID(), agency = UUID.randomUUID();
        db.update("INSERT INTO rental_schema.agencies(id, owner_user_id, name) VALUES (?, ?, 'Audit fleet')", agency, owner);

        String insert = """
                INSERT INTO rental_schema.rental_listings
                    (id, motorcycle_id, owner_user_id, agency_id, listing_type, status,
                    make, model, year, location, daily_price, has_rental_permission,
                    has_rc, has_permit, has_insurance, has_puc)
                VALUES (?, ?, ?, ?, 'AGENCY', ?, 'Honda', 'CB350', 2023,
                    ST_SetSRID(ST_MakePoint(0,0),4326)::geography, 500, true, ?, ?, ?, ?)
                """;
        UUID complete = UUID.randomUUID(), mixed = UUID.randomUUID(), allFalse = UUID.randomUUID();
        db.update(insert, complete, UUID.randomUUID(), owner, agency, "ACTIVE", true, true, true, true);
        db.update(insert, mixed, UUID.randomUUID(), owner, agency, "ACTIVE", true, false, true, false);
        db.update(insert, allFalse, UUID.randomUUID(), owner, agency, "INACTIVE", false, false, false, false);

        UUID legacyNull = UUID.randomUUID();
        db.update(insert, legacyNull, UUID.randomUUID(), owner, agency, "INACTIVE", true, true, true, null);

        String snapshot = """
                SELECT id, status, has_rc, has_permit, has_insurance, has_puc, updated_at
                FROM rental_schema.rental_listings WHERE owner_user_id=? ORDER BY id
                """;
        var before = db.queryForList(snapshot, owner);

        db.execute(new ClassPathResource("db/migration/V11__review_legacy_document_declarations.sql")
                .getContentAsString(StandardCharsets.UTF_8));
        assertThat(db.queryForList(snapshot, owner)).isEqualTo(before);

        UUID fresh = UUID.randomUUID();
        db.update(insert, fresh, UUID.randomUUID(), owner, agency, "INACTIVE", false, false, false, false);
        assertThat(db.queryForList("""
                SELECT id FROM rental_schema.rental_listings WHERE owner_user_id=? AND document_review_required
                """, UUID.class, owner)).containsExactlyInAnyOrder(mixed, allFalse, legacyNull);
        RentalListingDto legacy = listings.getListingById(legacyNull, owner);
        assertThat(legacy.getDocumentReviewRequired()).isTrue();
        assertThat(legacy.isHasPuc()).isFalse();
        RentalListingDto patch = new RentalListingDto();
        patch.setDescription("Updated text");
        listings.updateListing(legacyNull, owner, patch);
        entityManager.flush();
        assertThat(db.queryForObject(
                "SELECT has_puc IS NULL AND description='Updated text' FROM rental_schema.rental_listings WHERE id=?",
                Boolean.class, legacyNull)).isTrue();
    }
}
