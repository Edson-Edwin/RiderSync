package com.ridersync.rental;

import com.ridersync.rental.domain.OutboxEvent;
import com.ridersync.rental.repository.OutboxEventRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;
import static org.junit.jupiter.api.Assertions.assertEquals;

class OutboxLeaseIntegrationTest extends AbstractIntegrationTest {
    @Autowired OutboxEventRepository events;
    @Autowired JdbcTemplate db;

    @org.springframework.boot.test.mock.mockito.MockBean
    private com.ridersync.rental.service.OutboxScheduler scheduler;

    @Test
    void expiredWorkerCannotAcknowledgeOrReleaseTheNewClaim() {
        var id = events.saveAndFlush(new OutboxEvent("booking", UUID.randomUUID().toString(), "created", "{}")).getId();
        var first = UUID.randomUUID();
        var replacement = UUID.randomUUID();
        assertEquals(1, events.claim(id, first));
        assertEquals(0, events.claim(id, replacement));
        db.update("UPDATE rental_schema.outbox_events SET lease_until = now() WHERE id = ?", id);
        assertEquals(1, events.claim(id, replacement));
        assertEquals(0, events.acknowledge(id, first));
        assertEquals(0, events.release(id, first));
        assertEquals(1, events.acknowledge(id, replacement));
        assertEquals(0, events.claim(id, first));
    }
}
