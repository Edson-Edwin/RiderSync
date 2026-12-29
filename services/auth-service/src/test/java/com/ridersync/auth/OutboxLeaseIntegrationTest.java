package com.ridersync.auth;

import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.repository.OutboxEventRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;
import static org.junit.jupiter.api.Assertions.assertEquals;

class OutboxLeaseIntegrationTest extends AbstractIntegrationTest {
    @Autowired OutboxEventRepository events;
    @Autowired JdbcTemplate db;

    @Test
    void expiredWorkerCannotAcknowledgeOrReleaseTheNewClaim() {
        var id = events.saveAndFlush(new OutboxEvent("test.event", "{}")).getId();
        var first = UUID.randomUUID();
        var replacement = UUID.randomUUID();
        assertEquals(1, events.claim(id, first));
        assertEquals(0, events.claim(id, replacement));
        db.update("UPDATE auth_schema.outbox_events SET lease_until = now() WHERE id = ?", id);
        assertEquals(1, events.claim(id, replacement));
        assertEquals(0, events.acknowledge(id, first));
        assertEquals(0, events.release(id, first, "test failure"));
        assertEquals(1, events.acknowledge(id, replacement));
        assertEquals(0, events.claim(id, first));
    }
}
