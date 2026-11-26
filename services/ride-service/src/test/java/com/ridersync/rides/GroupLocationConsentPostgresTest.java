package com.ridersync.rides;

import com.ridersync.rides.service.GroupLocationConsent;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class GroupLocationConsentPostgresTest {
    @Test
    void exactGrantRequiresCurrentMembershipAndNeverResumesAfterRevocationOrRideEnd() throws Exception {
        String url = System.getenv().getOrDefault("RIDE_LOCATION_TEST_JDBC_URL",System.getenv("RIDE_RECAP_TEST_JDBC_URL"));
        assumeTrue(url != null && !url.isBlank(), "Use a dedicated blank PostgreSQL test database.");
        var source = new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        var db = new JdbcTemplate(source);
        var tx = new TransactionTemplate(new DataSourceTransactionManager(source));
        for (String migration : List.of("V1__init_rides_schema.sql","V28__ride_bike_choices.sql",
                "V31__ride_moderation_removals.sql","V32__ride_location_consent.sql")) {
            try (var resource = getClass().getResourceAsStream("/db/migration/"+migration)) {
                assertNotNull(resource,migration);
                db.execute(new String(resource.readAllBytes(),StandardCharsets.UTF_8));
            }
        }
        var consent = new GroupLocationConsent(db);
        UUID ride = UUID.randomUUID(), owner = UUID.randomUUID(), member = UUID.randomUUID(), outsider = UUID.randomUUID();
        UUID grant = UUID.randomUUID(), next = UUID.randomUUID(), canceled = UUID.randomUUID(), expires = UUID.randomUUID();
        db.update("INSERT INTO rides_schema.rides(id,creator_id,title,status) VALUES (?,?,?,'PLANNED')",ride,owner,"Loop");
        db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,status) VALUES (?,?,'ACCEPTED')",ride,member);
        assertThrows(ResponseStatusException.class,() -> tx.execute(t -> consent.start(ride,member,grant,60)));
        db.update("UPDATE rides_schema.rides SET status='ACTIVE' WHERE id=?",ride);
        assertThrows(ResponseStatusException.class,() -> tx.execute(t -> consent.start(ride,outsider,grant,60)));
        tx.executeWithoutResult(t -> consent.stop(ride,member,canceled));
        assertThrows(ResponseStatusException.class,() -> tx.execute(t -> consent.start(ride,member,canceled,60)));
        assertTrue(consent.senders(ride,owner).isEmpty());
        var accepted = tx.execute(t -> consent.start(ride,member,grant,60));
        assertEquals(accepted,tx.execute(t -> consent.start(ride,member,grant,60)));
        assertEquals(grant,consent.senders(ride,owner).getFirst().grantId());
        assertThrows(ResponseStatusException.class,() -> consent.check(ride,owner,grant));
        tx.execute(t -> consent.start(ride,member,next,60));
        assertThrows(ResponseStatusException.class,() -> consent.check(ride,member,grant));
        tx.executeWithoutResult(t -> consent.stop(ride,member,grant));
        consent.check(ride,member,next);
        db.update("DELETE FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?",ride,member);
        db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id,status) VALUES (?,?,'ACCEPTED')",ride,member);
        assertTrue(consent.senders(ride,owner).isEmpty());
        assertThrows(ResponseStatusException.class,() -> consent.check(ride,member,next));
        tx.execute(t -> consent.start(ride,owner,expires,60));
        db.update("UPDATE rides_schema.ride_location_grants SET expires_at=now()-interval '1 second' WHERE grant_id=?",expires);
        assertTrue(consent.senders(ride,member).isEmpty());
        assertThrows(ResponseStatusException.class,() -> consent.check(ride,owner,expires));
        UUID ending = UUID.randomUUID();
        tx.execute(t -> consent.start(ride,owner,ending,60));
        db.update("UPDATE rides_schema.rides SET status='COMPLETED' WHERE id=?",ride);
        assertThrows(ResponseStatusException.class,() -> consent.check(ride,owner,ending));
        assertThrows(ResponseStatusException.class,() -> consent.senders(ride,member));
    }
}
