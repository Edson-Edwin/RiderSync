package com.ridersync.rides.event;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@Testcontainers
class RideOutboxIntegrationTest {
    @Container static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");
    JdbcTemplate jdbc;
    TransactionTemplate transactions;
    RideEventPublisher publisher;
    KafkaTemplate<String, String> kafka;
    RideOutboxRelay relay;

    @BeforeEach @SuppressWarnings("unchecked")
    void setup() throws Exception {
        var source = new DriverManagerDataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
        jdbc = new JdbcTemplate(source);
        transactions = new TransactionTemplate(new DataSourceTransactionManager(source));
        jdbc.execute("DROP SCHEMA IF EXISTS rides_schema CASCADE; CREATE SCHEMA rides_schema");
        try (var migration = getClass().getResourceAsStream("/db/migration/V7__durable_ride_outbox.sql")) {
            jdbc.execute(new String(migration.readAllBytes(), StandardCharsets.UTF_8));
        }
        jdbc.execute("CREATE TABLE rides_schema.operational_outbox (LIKE rides_schema.ride_outbox INCLUDING ALL)");
        publisher = new RideEventPublisher(jdbc, new ObjectMapper());
        kafka = mock(KafkaTemplate.class);
        relay = new RideOutboxRelay(jdbc, kafka);
    }

    int count() { return jdbc.queryForObject("SELECT count(*) FROM rides_schema.ride_outbox", Integer.class); }

    @Test void rollbackAndBrokerFailureDoNotLoseEvents() throws Exception {
        UUID ride = UUID.randomUUID();
        transactions.executeWithoutResult(tx -> { publisher.publishRideCreated(ride, UUID.randomUUID(), "quoted \"ride\""); tx.setRollbackOnly(); });
        assertEquals(0, count());
        transactions.executeWithoutResult(tx -> publisher.publishRideCreated(ride, UUID.randomUUID(), "quoted \"ride\""));
        String payload = jdbc.queryForObject("SELECT payload FROM rides_schema.ride_outbox", String.class);
        assertEquals("quoted \"ride\"", new ObjectMapper().readTree(payload).get("title").asText());
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(CompletableFuture.failedFuture(new RuntimeException("offline")));
        relay.publishPending();
        assertEquals(1, count());
        jdbc.update("UPDATE rides_schema.ride_outbox SET available_at=now()");
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(CompletableFuture.completedFuture(null));
        relay.publishPending();
        assertEquals(0, count());
        verify(kafka, times(2)).send("ride.events", ride.toString(), payload);
    }

    @Test void lifecycleMessagesUseTheirDedicatedTopicAndRecipientKey() {
        UUID id = UUID.randomUUID(), recipient = UUID.randomUUID();
        String body = "{\"notice_id\":\"" + id + "\"}";
        jdbc.update("INSERT INTO rides_schema.operational_outbox(id,aggregate_key,payload) VALUES(?,?,?)",
                id, recipient.toString(), body);
        when(kafka.send("operational.notice", recipient.toString(), body)).thenReturn(CompletableFuture.completedFuture(null));
        relay.publishPending();
        verify(kafka).send("operational.notice", recipient.toString(), body);
        assertEquals(0, jdbc.queryForObject("SELECT count(*) FROM rides_schema.operational_outbox", Integer.class));
    }

    @Test void concurrentRelaysCannotClaimSamePendingEvent() throws Exception {
        transactions.executeWithoutResult(tx -> publisher.publishParticipantJoined(UUID.randomUUID(), UUID.randomUUID()));
        CountDownLatch sending = new CountDownLatch(1);
        var delivery = new CompletableFuture<org.springframework.kafka.support.SendResult<String, String>>();
        when(kafka.send(anyString(), anyString(), anyString())).thenAnswer(call -> { sending.countDown(); return delivery; });
        try (var executor = Executors.newSingleThreadExecutor()) {
            var task = executor.submit(relay::publishPending);
            assertTrue(sending.await(3, TimeUnit.SECONDS));
            new RideOutboxRelay(jdbc, kafka).publishPending();
            verify(kafka, times(1)).send(anyString(), anyString(), anyString());
            delivery.complete(null);
            task.get(5, TimeUnit.SECONDS);
            assertEquals(0, count());
        }
    }
}
