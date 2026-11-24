package com.ridersync.rides;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.service.ClubPollService;
import com.ridersync.rides.service.ClubService;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.mock;

class ClubPollPostgresTest {
    @Test
    void confirmsOneClubPlanAndInvitesEligibleRidersWithoutPublishingPrivateBallots() {
        String url = System.getenv("CLUB_POLL_TEST_JDBC_URL");
        assumeTrue(url != null && !url.isBlank(), "Provide an empty disposable PostgreSQL database.");
        var source = new DriverManagerDataSource(url, System.getenv("PGUSER"), System.getenv("PGPASSWORD"));
        var db = new JdbcTemplate(source);
        assertEquals(Boolean.TRUE, db.queryForObject("""
                SELECT to_regnamespace('rides_schema') IS NULL AND to_regnamespace('auth_schema') IS NULL
                """, Boolean.class), "Use an empty disposable test database.");
        db.execute("CREATE SCHEMA auth_schema");
        try {
            db.execute("""
                    CREATE TABLE auth_schema.users(
                        id uuid PRIMARY KEY, full_name text NOT NULL,
                        is_active boolean NOT NULL DEFAULT true, is_verified boolean NOT NULL DEFAULT true
                    )
                    """);
            Flyway.configure().dataSource(source).schemas("rides_schema").defaultSchema("rides_schema").load().migrate();
            exercise(db, new DataSourceTransactionManager(source));
        } finally {
            db.execute("DROP SCHEMA IF EXISTS rides_schema, auth_schema CASCADE");
        }
    }

    private void exercise(JdbcTemplate db, DataSourceTransactionManager manager) {
        Instant now = Instant.now();
        var clock = Clock.fixed(now, ZoneOffset.UTC);
        var json = new ObjectMapper().findAndRegisterModules();
        var clubs = new ClubService(db, mock(AuthServiceClient.class), manager);
        var service = new ClubPollService(clubs, db, json, clock);
        var tx = new TransactionTemplate(manager);
        UUID organizer = member(db, "Organizer");
        UUID rider = member(db, "Asha");
        UUID unavailable = member(db, "Dev");
        UUID abstained = member(db, "Kavi");
        UUID removedFromRide = member(db, "Mira");
        UUID outsider = member(db, "Other club");
        UUID club = tx.execute(status -> clubs.create(organizer, UUID.randomUUID(), "Western Ghats")).id();
        for (UUID id : List.of(rider, unavailable, abstained, removedFromRide)) {
            db.update("""
                    INSERT INTO rides_schema.club_members(club_id,user_id,display_name,status)
                    SELECT ?,id,full_name,'ACCEPTED' FROM auth_schema.users WHERE id=?
                    """, club, id);
        }

        var deadline = now.plus(Duration.ofDays(1)).atOffset(ZoneOffset.UTC);
        var saturday = deadline.plusDays(1).withNano(0);
        var sunday = saturday.plusDays(1);
        var create = new ClubPollService.Create(UUID.randomUUID(), "Breakfast ride", deadline,
                List.of(saturday, sunday), List.of("Hill road", "Coastal loop"));
        assertStatus(HttpStatus.FORBIDDEN, () -> tx.execute(status -> service.list(club, outsider, null)));
        assertStatus(HttpStatus.FORBIDDEN, () -> tx.execute(status -> service.create(club, rider, create)));
        var opened = tx.execute(status -> service.create(club, organizer, create));
        UUID id = opened.poll().id();
        assertEquals(id, tx.execute(status -> service.create(club, organizer, create)).poll().id());
        assertEquals(1, tx.execute(status -> service.list(club, rider, null)).polls().size());
        var changedRetry = new ClubPollService.Create(create.requestId(), "Different poll", deadline,
                create.departures(), create.routes());
        assertStatus(HttpStatus.CONFLICT, () -> tx.execute(status -> service.create(club, organizer, changedRetry)));
        assertStatus(HttpStatus.BAD_REQUEST, () -> tx.execute(status -> service.respond(club, id, rider,
                new ClubPollService.Ballot("VOTE", List.of(9), 0))));
        var vote = new ClubPollService.Ballot("VOTE", List.of(1, 0), 0);
        var memberView = tx.execute(status -> service.respond(club, id, rider, vote));
        assertEquals(List.of(0, 1), memberView.myResponse().availableDepartures());
        assertTrue(memberView.missing().isEmpty());
        tx.execute(status -> service.respond(club, id, unavailable,
                new ClubPollService.Ballot("UNAVAILABLE", List.of(), null)));
        tx.execute(status -> service.respond(club, id, abstained,
                new ClubPollService.Ballot("ABSTAIN", List.of(), null)));
        var managerView = tx.execute(status -> service.get(club, id, organizer));
        assertEquals(3, managerView.responded());
        assertEquals(List.of(1, 0), managerView.routeVotes());
        assertEquals(List.of("Mira", "Organizer"), managerView.missing().stream().map(ClubPollService.MissingMember::displayName).toList());
        assertNull(managerView.myResponse());
        var closed = new ClubPollService(clubs, db, json, Clock.fixed(deadline.toInstant(), ZoneOffset.UTC));
        assertStatus(HttpStatus.CONFLICT, () -> tx.execute(status -> closed.respond(club, id, rider, vote)));

        UUID ride = db.queryForObject("""
                INSERT INTO rides_schema.rides(creator_id,title,status,privacy,scheduled_at,immediate_departure)
                VALUES(?,'Coastal breakfast ride','PUBLISHED','PRIVATE',?,false) RETURNING id
                """, UUID.class, organizer, Timestamp.from(sunday.toInstant()));
        db.update("INSERT INTO rides_schema.ride_moderation_removals(ride_id,user_id) VALUES(?,?)", ride, removedFromRide);
        db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id) VALUES(?,?)", ride, abstained);
        var wrongDate = new ClubPollService.Confirm(0, 1, ride);
        var confirm = new ClubPollService.Confirm(1, 1, ride);
        assertStatus(HttpStatus.CONFLICT, () -> tx.execute(status -> service.confirm(club, id, organizer, wrongDate)));
        assertStatus(HttpStatus.FORBIDDEN, () -> tx.execute(status -> service.confirm(club, id, rider, confirm)));
        var result = tx.execute(status -> service.confirm(club, id, organizer, confirm));
        assertEquals(result, tx.execute(status -> service.confirm(club, id, organizer, confirm)));
        assertEquals("CONFIRMED", result.poll().status());
        assertEquals(1, result.chosenRoute());
        assertEquals(ride, result.rideId());
        assertEquals(List.of(rider), db.queryForList("""
                SELECT user_id FROM rides_schema.ride_participants WHERE ride_id=? AND status='INVITED'
                """, UUID.class, ride));
        assertEquals(1, db.queryForObject("""
                SELECT count(*) FROM rides_schema.club_activity WHERE club_id=? AND kind='RIDE_POLL_CONFIRMED'
                """, Integer.class, club));
        var invited = tx.execute(status -> service.get(club, id, rider));
        assertEquals("INVITED", invited.myRideStatus());
        assertNull(invited.rideId());
        assertNull(tx.execute(status -> service.get(club, id, unavailable)).myRideStatus());
        assertStatus(HttpStatus.CONFLICT, () -> tx.execute(status -> service.respond(club, id, rider, vote)));

        db.update("DELETE FROM auth_schema.users WHERE id=?", rider);
        assertEquals(2, tx.execute(status -> service.get(club, id, organizer)).responded());
        assertStatus(HttpStatus.FORBIDDEN, () -> tx.execute(status -> service.get(club, id, rider)));
    }

    private static UUID member(JdbcTemplate db, String name) {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO auth_schema.users(id,full_name) VALUES(?,?)", id, name);
        return id;
    }

    private static void assertStatus(HttpStatus status, Runnable call) {
        assertEquals(status, assertThrows(ResponseStatusException.class, call::run).getStatusCode());
    }
}
