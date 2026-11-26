package com.ridersync.rides;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
class RidePublicationMigrationTest {
    @Container
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");

    @Test
    void promotesAPublishedBaseRideAndItsReceiptThroughClubMigrations(@TempDir Path baseMigrations) throws Exception {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        var resources = new PathMatchingResourcePatternResolver().getResources("classpath:db/migration/V*.sql");
        for (var resource : resources) {
            String name = resource.getFilename();
            int version = Integer.parseInt(name.substring(1, name.indexOf("__")));
            if (version <= 18 || version == 50) {
                try (var stream = resource.getInputStream()) {
                    Files.copy(stream, baseMigrations.resolve(name));
                }
            }
        }
        Flyway.configure().dataSource(source).schemas("rides_schema").locations("filesystem:" + baseMigrations)
                .load().migrate();
        var db = new JdbcTemplate(source);
        UUID owner = UUID.randomUUID(), ride = UUID.randomUUID(), key = UUID.randomUUID();
        db.update("insert into rides_schema.rides(id,creator_id,title) values (?,?,'Base ride')", ride, owner);
        db.update("""
                insert into rides_schema.ride_publication_receipts(intent_hash,payload_hash,ride_id)
                values(sha256(convert_to(?, 'UTF8')), sha256('body'), ?)
                """, owner + "/" + key, ride);
        Flyway.configure().dataSource(source).schemas("rides_schema").outOfOrder(true).load().migrate();
        Flyway.configure().dataSource(source).schemas("rides_schema").load().validate();
        assertThat(db.queryForObject("select title from rides_schema.rides where id=?", String.class, ride)).isEqualTo("Base ride");
        assertThat(db.queryForObject("select ride_id from rides_schema.ride_publication_receipts where intent_hash=sha256(convert_to(?, 'UTF8'))",
                UUID.class, owner + "/" + key)).isEqualTo(ride);
        assertThat(db.queryForObject("select count(*) from rides_schema.flyway_schema_history where version='49' and success", Integer.class)).isOne();
    }
}
