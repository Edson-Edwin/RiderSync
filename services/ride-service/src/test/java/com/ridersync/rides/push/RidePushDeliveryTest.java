package com.ridersync.rides.push;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;

public class RidePushDeliveryTest {
    @Test
    void limitsLockScreenContentAndOnlyRemovesExplicitlyUnregisteredTokens() throws Exception {
        UUID ride = UUID.randomUUID();
        var json = new ObjectMapper();
        var payload = json.valueToTree(FirebaseRideSender.message("fixture", ride, 2)).get("message");
        assertEquals(Map.of("ride_id",ride.toString(),"version","2"), json.convertValue(payload.get("data"), Map.class));
        assertFalse(payload.has("notification")); // Browsers render data messages in the service worker.
        assertEquals("RiderSync",payload.at("/android/notification/title").asText());
        assertEquals("RiderSync",payload.at("/apns/payload/aps/alert/title").asText());
        assertEquals(FirebaseRideSender.Result.ACCEPTED,FirebaseRideSender.classify(200,"{}",json));
        assertEquals(FirebaseRideSender.Result.RETRY,FirebaseRideSender.classify(404,"{}",json));
        assertEquals(FirebaseRideSender.Result.RETRY,FirebaseRideSender.classify(429,"{}",json));
        assertEquals(FirebaseRideSender.Result.UNREGISTERED,FirebaseRideSender.classify(404,
                "{\"error\":{\"details\":[{\"errorCode\":\"UNREGISTERED\"}]}}",json));
    }

    public static void verify(JdbcTemplate db, TransactionTemplate tx) {
        var env = new MockEnvironment().withProperty("RIDE_PUSH_PROJECT_ID", "test-ridesync-project");
        var devices = new RidePushDevices(db, env);
        var received = new ArrayList<String>();
        var results = new ArrayDeque<>(List.of(FirebaseRideSender.Result.RETRY, FirebaseRideSender.Result.ACCEPTED,
                FirebaseRideSender.Result.UNREGISTERED));
        var sender = new FirebaseRideSender(new ObjectMapper()) {
            @Override Result send(String project, String token, UUID ride, long version) {
                received.add(token + "@" + version);
                return results.remove();
            }
        };
        var worker = new RidePushWorker(db, sender, env);
        UUID rider = UUID.randomUUID(), leader = UUID.randomUUID(), ride = UUID.randomUUID(), phone = UUID.randomUUID();
        if (Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL", Boolean.class))) {
            for (var id : List.of(rider, leader)) db.update("INSERT INTO auth_schema.users(id,email,hashed_password) VALUES(?,?,'unused')", id, id + "@example.test");
        }
        db.update("INSERT INTO rides_schema.rides(id,title,creator_id,status) VALUES (?,'Test ride',?,'PLANNED')", ride, leader);
        for (var member : List.of(rider, leader)) db.update("INSERT INTO rides_schema.ride_participants(ride_id,user_id) VALUES (?,?)", ride, member);
        Runnable publish = () -> db.queryForObject("SELECT rides_schema.publish_plan_update(?,?,'PLAN_CHANGED','[{\"field\":\"DEPARTURE\",\"before\":\"08:00\",\"after\":\"09:00\"}]')", Long.class, ride, leader);
        var registration = new RidePushDevices.Registration("fixture_token_12345");
        Runnable enable = () -> tx.executeWithoutResult(t -> devices.enable(rider, phone, registration));
        publish.run();
        enable.run();
        worker.drain();
        assertTrue(received.isEmpty(), "New opt-in must not replay earlier notices");
        publish.run();
        worker.drain();
        worker.drain();
        assertEquals(List.of("fixture_token_12345@2"), received, "Transient failures back off");
        db.update("UPDATE rides_schema.ride_push_deliveries SET due_at=now()");
        worker.drain();
        worker.drain();
        assertEquals(2, received.size(), "Provider acceptance completes the job");
        assertNull(db.queryForObject("SELECT acknowledged_at FROM rides_schema.ride_plan_receipts WHERE ride_id=? AND user_id=? AND version=2", java.sql.Timestamp.class, ride, rider));
        publish.run();
        db.update("UPDATE rides_schema.ride_plan_receipts SET acknowledged_at=now() WHERE ride_id=? AND user_id=? AND version=3", ride, rider);
        worker.drain();
        publish.run();
        tx.executeWithoutResult(t -> devices.disable(rider, phone));
        worker.drain();
        assertEquals(2, received.size(), "Acknowledgment and opt-out suppress outstanding pushes");
        enable.run();
        publish.run();
        tx.executeWithoutResult(t -> devices.enable(leader, phone, registration));
        worker.drain();
        assertEquals(2, received.size(), "New account cannot receive a previous account's queued notice");
        tx.executeWithoutResult(t -> devices.disable(leader, phone));
        enable.run();
        publish.run();
        worker.drain();
        assertEquals(List.of("fixture_token_12345@2", "fixture_token_12345@2", "fixture_token_12345@6"), received);
        assertEquals(0, db.queryForObject("SELECT count(*) FROM rides_schema.ride_push_devices WHERE installation_id=?", Integer.class, phone));
    }
}
