package com.ridersync.rides;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class RideInvitationPostgresTest {
    @Test
    void preservesLegacyInvitationAndRedactsDeletedSenderWithoutRemovingPendingSeat() throws Exception {
        String url = System.getenv("RIDE_INVITATION_TEST_JDBC_URL");
        assumeTrue(url != null && !url.isBlank(), "Provide an empty disposable PostgreSQL database.");
        var db = new JdbcTemplate(new DriverManagerDataSource(url, System.getenv("PGUSER"), System.getenv("PGPASSWORD")));
        db.execute("CREATE SCHEMA rides_schema; CREATE SCHEMA auth_schema");
        try {
            db.execute("""
                CREATE TABLE auth_schema.users(id uuid PRIMARY KEY);
                CREATE TABLE rides_schema.ride_participants(id uuid PRIMARY KEY, status text, joined_at timestamptz DEFAULT now());
                """);
            UUID legacy = UUID.randomUUID(), invitation = UUID.randomUUID(), inviter = UUID.randomUUID();
            db.update("INSERT INTO rides_schema.ride_participants(id,status) VALUES(?,'INVITED')", legacy);
            try (var migration = getClass().getResourceAsStream("/db/migration/V33__invitation_provenance.sql")) {
                assertNotNull(migration);
                db.execute(new String(migration.readAllBytes(), StandardCharsets.UTF_8));
            }
            var legacyRow = db.queryForMap("SELECT * FROM rides_schema.ride_participants WHERE id=?", legacy);
            assertNull(legacyRow.get("invited_by"));
            assertNull(legacyRow.get("invited_at"));
            assertNotNull(legacyRow.get("joined_at"));

            db.update("INSERT INTO auth_schema.users(id) VALUES(?)", inviter);
            db.update("""
                INSERT INTO rides_schema.ride_participants(id,status,invited_by,invited_at)
                VALUES(?,'INVITED',?,now())
                """, invitation, inviter);
            assertEquals(inviter, db.queryForObject("SELECT invited_by FROM rides_schema.ride_participants WHERE id=?",
                    UUID.class, invitation));
            db.update("DELETE FROM auth_schema.users WHERE id=?", inviter);
            var pending = db.queryForMap("SELECT status,invited_by,invited_at FROM rides_schema.ride_participants WHERE id=?", invitation);
            assertEquals("INVITED", pending.get("status"));
            assertNull(pending.get("invited_by"));
            assertNotNull(pending.get("invited_at"));
        } finally {
            db.execute("DROP SCHEMA rides_schema, auth_schema CASCADE");
        }
    }
}
