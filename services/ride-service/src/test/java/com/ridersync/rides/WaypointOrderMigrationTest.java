package com.ridersync.rides;

import java.time.Instant;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers
class WaypointOrderMigrationTest {
    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");

    @Test
    void repairsLegacyPositionsDeterministicallyAndPreservesDistinctVisits() {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var migrations = Flyway.configure().dataSource(source).schemas("rides_schema");
        migrations.target("12").load().migrate();
        var db = new JdbcTemplate(source);
        UUID repair = UUID.randomUUID(), control = UUID.randomUUID();
        for (UUID ride : new UUID[]{repair, control}) {
            db.update("INSERT INTO rides_schema.rides(id, title, updated_at) VALUES (?, 'Route', '2025-01-01T00:00:00Z')", ride);
        }
        String insert = """
                INSERT INTO rides_schema.waypoints(id, ride_id, sequence_order, location_name, latitude, longitude, created_at)
                VALUES (?, ?, ?, ?, 9.9, 76.2, CAST(? AS timestamptz))
                """;
        UUID start = new UUID(0, 1), first = new UUID(0, 2), second = new UUID(0, 3), finish = new UUID(0, 4);
        db.update(insert, finish, repair, 7, "Depot", "2025-01-01T10:01:00Z");
        db.update(insert, second, repair, 7, "Second visit", "2025-01-01T10:00:00Z");
        db.update(insert, first, repair, 7, "First visit", "2025-01-01T10:00:00Z");
        db.update(insert, start, repair, -1, "Depot", "2025-01-01T10:00:00Z");
        db.update(insert, UUID.randomUUID(), control, 0, "Other ride", null);

        migrations.target("13").load().migrate();

        String stops = " FROM rides_schema.waypoints WHERE ride_id=? ORDER BY sequence_order";
        assertThat(db.queryForList("SELECT id" + stops, UUID.class, repair)).containsExactly(start, first, second, finish);
        assertThat(db.queryForList("SELECT sequence_order" + stops, Integer.class, repair)).containsExactly(0, 1, 2, 3);
        String revision = "SELECT updated_at FROM rides_schema.rides WHERE id=?";
        Instant originalRevision = Instant.parse("2025-01-01T00:00:00Z");
        assertThat(db.queryForObject(revision, java.sql.Timestamp.class, repair).toInstant()).isAfter(originalRevision);
        assertThat(db.queryForObject(revision, java.sql.Timestamp.class, control).toInstant()).isEqualTo(originalRevision);

        assertThatThrownBy(() -> db.update(insert, UUID.randomUUID(), repair, 0, "Duplicate position", null))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> db.update(insert, UUID.randomUUID(), repair, -1, "Negative position", null))
                .isInstanceOf(DataIntegrityViolationException.class);
        db.update("UPDATE rides_schema.waypoints SET sequence_order=3-sequence_order WHERE ride_id=? AND sequence_order IN (1,2)", repair);
        assertThat(db.queryForList("SELECT id" + stops, UUID.class, repair)).containsExactly(start, second, first, finish);
    }
}
