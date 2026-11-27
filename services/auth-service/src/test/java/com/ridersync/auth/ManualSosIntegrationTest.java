package com.ridersync.auth;

import com.fasterxml.jackson.databind.JsonNode;
import com.ridersync.auth.security.JwtTokenProvider;
import com.ridersync.auth.service.ManualSosService;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.assertThat;

class ManualSosIntegrationTest extends AbstractIntegrationTest {
    @Autowired TestRestTemplate http;
    @Autowired JdbcTemplate db;
    @Autowired JwtTokenProvider jwt;
    @Autowired ManualSosService service;

    private static final String SOS = "/api/v1/users/me/sos";
    private static final String ACK = "/api/v1/auth/sos/ack";

    private UUID user() {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO auth_schema.users(id,email,hashed_password) VALUES(?,?,?)", id, id + "@example.com", "unused");
        return id;
    }

    private UUID contact(UUID owner, String name, String number) {
        return db.queryForObject("INSERT INTO auth_schema.emergency_contacts(user_id,name,phone_number) VALUES(?,?,?) RETURNING id",
                UUID.class, owner, name, number);
    }

    private ResponseEntity<JsonNode> call(HttpMethod method, String path, UUID owner, Map<String, ?> body) {
        var headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        if (owner != null) headers.setBearerAuth(jwt.generateToken(owner, owner + "@example.com", "ROLE_USER"));
        return http.exchange(path, method, new HttpEntity<>(body, headers), JsonNode.class);
    }

    @Test void retriesAndPerRecipientAcknowledgmentsRemainConsistentAcrossDevices() throws Exception {
        var owner = user();
        var otherOwner = user();
        var alice = contact(owner, "Alice", "+919876543210");
        var bob = contact(owner, "Bob", "+919876543211");
        var foreign = contact(otherOwner, "Other", "+919876543212");
        UUID key = UUID.randomUUID();
        var both = Map.of("request_id", key, "contact_ids", List.of(alice, bob));
        assertThat(call(HttpMethod.GET, SOS, owner, null).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(call(HttpMethod.POST, SOS, null, both).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(call(HttpMethod.POST, SOS, owner, Map.of("request_id",key,"contact_ids",List.of(alice,foreign)))
                .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        // Concurrent retries of one request produce one incident and the same recipient links.
        var first = CompletableFuture.supplyAsync(() -> call(HttpMethod.POST, SOS, owner, both));
        var replay = call(HttpMethod.POST, SOS, owner, Map.of("request_id", key, "contact_ids", List.of(bob, alice)));
        var created = first.get(20, TimeUnit.SECONDS);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(replay.getBody()).isEqualTo(created.getBody());
        assertThat(created.getHeaders().getCacheControl()).contains("no-store");
        var incident = created.getBody();
        assertThat(incident.get("status").asText()).isEqualTo("OPEN");
        var recipients = incident.get("recipients");
        assertThat(recipients.size()).isEqualTo(2);
        assertThat(recipients.get(0).get("contact_id").asText()).isEqualTo(alice.toString());
        assertThat(recipients.get(0).get("phone_number").asText()).isEqualTo("+919876543210");
        String path = SOS + "/" + incident.get("id").asText();
        String attempt = path + "/recipients/" + recipients.get(0).get("id").asText() + "/attempt";
        String ack = recipients.get(0).get("ack_path").asText().split("#", 2)[1];
        String bobAck = recipients.get(1).get("ack_path").asText().split("#", 2)[1];

        assertThat(call(HttpMethod.POST, SOS, owner, Map.of("request_id",key,"contact_ids",List.of(alice)))
                .getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(call(HttpMethod.POST, path + "/close", otherOwner, Map.of("status","CANCELLED")).getStatusCode())
                .isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(call(HttpMethod.POST, attempt, owner, Map.of("status","DELIVERED")).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        for (String result : List.of("COMPOSER_FAILED", "COMPOSER_OPENED")) {
            assertThat(call(HttpMethod.POST, attempt, owner, Map.of("status", result)).getBody()
                    .get("recipients").get(0).get("status").asText()).isEqualTo(result);
        }
        for (String outcome : List.of("SUBMITTED", "CANCELLED", "FAILED")) {
            assertThat(call(HttpMethod.POST, attempt, owner, Map.of("status", "COMPOSER_OPENED",
                    "composer_outcome", outcome)).getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(service.latest(owner).recipients().get(0).composerOutcome()).isEqualTo(outcome);
        }
        assertThat(call(HttpMethod.POST, attempt, owner, Map.of("status", "COMPOSER_OPENED",
                "composer_outcome", "DELIVERED")).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        for (int i=0; i<2; i++) {
            var acked = call(HttpMethod.POST, ACK, null, Map.of("token", ack));
            assertThat(acked.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
            assertThat(acked.getBody()).isNull();
        }
        var afterRetry = call(HttpMethod.POST, attempt, owner, Map.of("status","COMPOSER_FAILED")).getBody().get("recipients");
        assertThat(afterRetry.get(0).get("status").asText()).isEqualTo("ACKNOWLEDGED");
        assertThat(afterRetry.get(1).get("status").asText()).isEqualTo("REQUESTED");
        var closed = call(HttpMethod.POST, path + "/close", owner, Map.of("status","CANCELLED")).getBody();
        assertThat(closed.get("status").asText()).isEqualTo("CANCELLED");
        assertThat(closed.get("recipients").get(0).get("ack_path").isNull()).isTrue();
        for (String invalid : List.of(ack, bobAck, "invalid")) {
            var unavailable = call(HttpMethod.POST, ACK, null, Map.of("token", invalid));
            assertThat(unavailable.getStatusCode()).isEqualTo(HttpStatus.GONE);
            assertThat(unavailable.getBody()).isNull();
        }
        assertThat(call(HttpMethod.POST, path + "/close", owner, Map.of("status","CANCELLED")).getStatusCode())
                .isEqualTo(HttpStatus.OK);
        assertThat(call(HttpMethod.POST, path + "/close", owner, Map.of("status","RESOLVED")).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT);
    }

    @Test void expiryAndAccountDeletionRemoveAccessAndRetentionRemovesSnapshots() {
        var owner = user();
        var c = contact(owner, "Test friend", "+919876543213");
        var incident = service.create(owner, UUID.randomUUID(), List.of(c));
        var receipt = incident.recipients().get(0);
        String token = receipt.ackPath().split("#", 2)[1];
        String wrongMac = token.substring(0, 37) + (token.charAt(37) == 'A' ? 'B' : 'A') + token.substring(38);
        assertThat(service.acknowledge(wrongMac)).isFalse();
        db.update("UPDATE auth_schema.sos_incidents SET expires_at=now()-interval '2 days' WHERE id=?", incident.id());
        assertThat(service.acknowledge(token)).isFalse();
        assertThat(service.latest(owner).status()).isEqualTo("EXPIRED");
        assertThat(service.latest(owner).recipients().get(0).ackPath()).isNull();
        service.purge();
        assertThat(service.latest(owner)).isNull();
        assertThat(db.queryForObject("SELECT count(*) FROM auth_schema.sos_recipients WHERE id=?", Integer.class, receipt.id())).isZero();

        var next = service.create(owner, UUID.randomUUID(), List.of(c));
        assertThat(service.close(owner, next.id(), "RESOLVED").status()).isEqualTo("RESOLVED");
        var again = service.create(owner, UUID.randomUUID(), List.of(c));
        db.update("DELETE FROM auth_schema.users WHERE id=?", owner);
        assertThat(service.acknowledge(again.recipients().get(0).ackPath().split("#",2)[1])).isFalse();
        assertThat(service.latest(owner)).isNull();
    }
}
