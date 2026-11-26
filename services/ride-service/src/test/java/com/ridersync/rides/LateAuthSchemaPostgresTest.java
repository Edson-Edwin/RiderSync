package com.ridersync.rides;

import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class LateAuthSchemaPostgresTest {
    @Test void standaloneWritesRemainAvailableAndNewSharedWritesRequireALivingAccount() {
        String url=System.getenv("RIDE_ACCOUNT_FENCE_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide a dedicated blank PostgreSQL fixture.");
        var source=new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        var db=new JdbcTemplate(source);
        assertTrue(db.queryForObject("SELECT to_regnamespace('auth_schema') IS NULL AND to_regnamespace('rides_schema') IS NULL",Boolean.class));
        try {
            var config=Flyway.configure().dataSource(source).schemas("rides_schema").defaultSchema("rides_schema");
            config.target("47").load().migrate();
            UUID splitOwner=UUID.randomUUID();
            var ride=db.queryForObject("INSERT INTO rides_schema.rides(creator_id,title,status) VALUES(?,'Local','ACTIVE') RETURNING id",UUID.class,splitOwner);
            Flyway.configure().dataSource(source).schemas("rides_schema").defaultSchema("rides_schema").load().migrate();
            db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id) VALUES(?,?)",ride,UUID.randomUUID());
            db.execute("CREATE SCHEMA auth_schema; CREATE TABLE auth_schema.users(id uuid PRIMARY KEY)");
            UUID valid=UUID.randomUUID(),gone=UUID.randomUUID();
            db.update("INSERT INTO auth_schema.users VALUES(?)",valid);
            db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id) VALUES(?,?)",ride,valid);
            assertThrows(DataIntegrityViolationException.class,()->db.update("INSERT INTO rides_schema.rides(creator_id,title) VALUES(?,'Rejected')",gone));
            assertThrows(DataIntegrityViolationException.class,()->db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id) VALUES(?,?)",ride,gone));
            assertThrows(DataIntegrityViolationException.class,()->db.update("INSERT INTO rides_schema.rider_statuses(ride_id,user_id,status) VALUES(?,?,'READY')",ride,gone));
            assertThrows(DataIntegrityViolationException.class,()->db.update("INSERT INTO rides_schema.ride_location_snapshots(ride_id,user_id,latitude,longitude) VALUES(?,?,9,76)",ride,gone));
        } finally { db.execute("DROP SCHEMA IF EXISTS rides_schema,auth_schema CASCADE"); }
    }
}
