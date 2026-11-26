package com.ridersync.auth.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class SupportCasePostgresTest {
    @Test
    void verifiesEvidenceAndFencesReviewerConflictsAcrossClaimsAndAppeals() throws Exception {
        String url = System.getenv("SUPPORT_CASE_TEST_JDBC_URL");
        assumeTrue(url != null && !url.isBlank(), "Provide an empty disposable PostgreSQL database.");
        JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(url,
                System.getenv("PGUSER"), System.getenv("PGPASSWORD")));
        migrate(db, "V1__init_auth_schema.sql", "V2__add_outbox_and_refresh_tokens.sql",
                "V5__add_role_to_users.sql", "V8__account_security_and_support.sql");
        try {
            UUID reporter = staff(db), accused = staff(db), reviewer = staff(db), second = staff(db);
            UUID outsider = staff(db), ride = UUID.randomUUID(), booking = UUID.randomUUID();
            UUID listing = UUID.randomUUID(), caseId = UUID.randomUUID(), legacy = UUID.randomUUID();
            db.update("""
                INSERT INTO auth_schema.support_cases(id,user_id,category,subject,description,status)
                VALUES(?,?,'SUPPORT','Legacy report','Review already closed','RESOLVED')
                """, legacy, reporter);
            db.update("""
                INSERT INTO auth_schema.audit_log(id,actor_id,action,target_id,detail)
                VALUES(?,?,'CASE_RESOLVED',?,'Legacy reviewer response')
                """, UUID.randomUUID(), reviewer, legacy.toString());
            migrate(db, "V18__private_support_review.sql", "V21__expire_private_support_reads.sql");
            assertEquals(reviewer, db.queryForObject(
                    "SELECT reviewer_id FROM auth_schema.support_cases WHERE id=?", UUID.class, legacy));

            db.execute("""
                CREATE SCHEMA rides_schema;
                CREATE TABLE rides_schema.rides(id uuid PRIMARY KEY,creator_id uuid);
                CREATE TABLE rides_schema.ride_participants(ride_id uuid,user_id uuid,status text);
                CREATE SCHEMA chat_schema;
                CREATE TABLE chat_schema.messages(id text PRIMARY KEY,ride_id text,sender_id text,sequence bigint);
                CREATE TABLE chat_schema.cleared_chats(ride_id text,user_id text,through_sequence bigint);
                CREATE SCHEMA rental_schema;
                CREATE TABLE rental_schema.rental_listings(id uuid PRIMARY KEY,owner_user_id uuid);
                CREATE TABLE rental_schema.bookings(id uuid PRIMARY KEY,listing_id uuid,renter_user_id uuid);
                """);
            db.update("INSERT INTO rides_schema.rides VALUES(?,?)", ride, accused);
            db.update("INSERT INTO rides_schema.ride_participants VALUES(?,?,'ACCEPTED')", ride, reporter);
            db.update("INSERT INTO rides_schema.ride_participants VALUES(?,?,'WAITLISTED')", ride, outsider);
            db.update("INSERT INTO chat_schema.messages VALUES('private-message',?,?,1)", ride.toString(), accused.toString());
            db.update("INSERT INTO rental_schema.rental_listings VALUES(?,?)", listing, accused);
            db.update("INSERT INTO rental_schema.bookings VALUES(?,?,?)", booking, listing, reporter);

            SupportCaseService service = new SupportCaseService(db);
            assertEquals(accused, service.verify(reporter, "RIDE", ride.toString(), null).other());
            assertEquals(accused, service.verify(reporter, "BOOKING", booking.toString(), null).other());
            assertEquals(reporter, service.verify(accused, "BOOKING", booking.toString(), null).other());
            var linked = service.verify(reporter, "MESSAGE", "private-message", null);
            assertEquals(accused, linked.other());
            missing(() -> service.verify(outsider, "RIDE", ride.toString(), null));
            missing(() -> service.verify(reporter, "RIDE", ride.toString(), outsider.toString()));
            missing(() -> service.verify(outsider, "BOOKING", booking.toString(), null));
            missing(() -> service.verify(outsider, "MESSAGE", "private-message", null));
            db.update("INSERT INTO chat_schema.cleared_chats VALUES(?,?,1)", ride.toString(), reporter.toString());
            missing(() -> service.verify(reporter, "MESSAGE", "private-message", null));

            db.update("""
                INSERT INTO auth_schema.support_cases(id,user_id,category,subject,description,reference_type,
                    reference_id,reported_user_id) VALUES(?,?,'MODERATION','Private subject','Private note',?,?,?)
                """, caseId, reporter, linked.type(), linked.id(), linked.other());
            assertTrue(rows(service, reporter, "OPEN").isEmpty());
            assertTrue(rows(service, accused, "OPEN").isEmpty());
            Map<String,Object> blind = rows(service, reviewer, "OPEN").getFirst();
            assertEquals("HIGH", blind.get("severity"));
            assertEquals("TRUST_AND_SAFETY", blind.get("team"));
            assertNull(blind.get("description"));
            assertNull(blind.get("reference_id"));
            assertFalse(blind.containsKey("user_id"));
            missing(() -> service.claim(reporter, caseId));
            missing(() -> service.claim(accused, caseId));

            var start = new CountDownLatch(1);
            UUID winner, other;
            try (var pool = Executors.newFixedThreadPool(2)) {
                var firstClaim = pool.submit(() -> startsClaim(service, reviewer, caseId, start));
                var secondClaim = pool.submit(() -> startsClaim(service, second, caseId, start));
                start.countDown();
                boolean firstWon = firstClaim.get(5, TimeUnit.SECONDS);
                assertNotEquals(firstWon, secondClaim.get(5, TimeUnit.SECONDS));
                winner = firstWon ? reviewer : second;
                other = firstWon ? second : reviewer;
            }
            assertFalse(service.claim(winner, caseId));
            assertEquals("Private note", rows(service, winner, "IN_REVIEW").getFirst().get("description"));
            assertNull(rows(service, other, "IN_REVIEW").getFirst().get("description"));
            var accesses = db.queryForList("""
                SELECT actor_id,detail FROM auth_schema.audit_log WHERE action='CASE_VIEWED' AND target_id=?
                """, caseId.toString());
            assertEquals(List.of(Map.of("actor_id",winner,"detail","")), accesses);
            db.update("UPDATE auth_schema.audit_log SET created_at=now()-interval '91 days' WHERE action='CASE_VIEWED'");
            service.purgeAccessHistory();
            assertEquals(0, db.queryForObject("SELECT count(*) FROM auth_schema.audit_log WHERE action='CASE_VIEWED'",Integer.class));
            assertTrue(service.own(outsider).isEmpty());
            assertEquals("Private note", service.own(reporter).stream()
                    .filter(row -> caseId.equals(row.get("id"))).findFirst().orElseThrow().get("description"));
            long revision = (Long) rows(service, winner, "IN_REVIEW").getFirst().get("revision");
            assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                    () -> service.update(other, caseId, "RESOLVED", "Bypass", revision)).getStatusCode());
            assertEquals(HttpStatus.CONFLICT, assertThrows(ResponseStatusException.class,
                    () -> service.update(winner, caseId, "RESOLVED", "Stale review", revision-1)).getStatusCode());
            service.update(winner, caseId, "RESOLVED", "Original response", revision);
            missing(() -> service.appeal(outsider, caseId, "Not mine"));
            service.appeal(reporter, caseId, "Review again");
            missing(() -> service.claim(winner, caseId));
            assertTrue(service.claim(other, caseId));
            Map<String,Object> appeal = rows(service, other, "IN_REVIEW").getFirst();
            assertEquals("Review again", appeal.get("appeal_reason"));
            assertEquals("Original response", appeal.get("original_resolution"));
            service.update(other, caseId, "REJECTED", "Second response", (Long) appeal.get("revision"));
            missing(() -> service.appeal(reporter, caseId, "Repeated appeal"));
        } finally {
            db.execute("DROP SCHEMA IF EXISTS chat_schema,rental_schema,rides_schema,auth_schema CASCADE");
        }
    }

    private static boolean startsClaim(SupportCaseService service, UUID worker, UUID id, CountDownLatch start)
            throws InterruptedException {
        assertTrue(start.await(5, TimeUnit.SECONDS));
        try {
            return service.claim(worker, id);
        } catch (ResponseStatusException error) {
            assertEquals(HttpStatus.NOT_FOUND, error.getStatusCode());
            return false;
        }
    }

    private static UUID staff(JdbcTemplate db) {
        UUID user = UUID.randomUUID();
        db.update("INSERT INTO auth_schema.users(id,email,hashed_password,role) VALUES(?,?,'-', 'ROLE_ADMIN')",
                user, user + "@example.test");
        return user;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String,Object>> rows(SupportCaseService service, UUID user, String state) {
        return (List<Map<String,Object>>) service.queue(user, state, 0, false);
    }

    private static void missing(org.junit.jupiter.api.function.Executable request) {
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(ResponseStatusException.class, request).getStatusCode());
    }

    private static void migrate(JdbcTemplate db, String... migrations) throws IOException {
        for (String migration:migrations) {
            try (var sql=SupportCasePostgresTest.class.getResourceAsStream("/db/migration/"+migration)) {
                assertNotNull(sql, migration);
                db.execute(new String(sql.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
    }
}
