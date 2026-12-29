package com.ridersync.rides.event;

import org.apache.kafka.clients.producer.ProducerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/** At-least-once delivery. Stable eventId permits downstream deduplication. */
@Component
public class RideOutboxRelay {
    private static final Logger log = LoggerFactory.getLogger(RideOutboxRelay.class);
    private final JdbcTemplate jdbc;
    private final KafkaTemplate<String, String> kafka;
    record Pending(UUID id, String key, String payload) {}

    public RideOutboxRelay(JdbcTemplate jdbc, KafkaTemplate<String, String> kafka) {
        this.jdbc = jdbc;
        this.kafka = kafka;
    }

    @Scheduled(fixedDelayString = "${ride.outbox.delay-ms:5000}")
    public void publishPending() {
        for (int i = 0; i < 20; i++) {
            UUID lease = UUID.randomUUID();
            // The claim commits before network I/O, releasing the pooled connection.
            List<Pending> events = jdbc.query("""
                    WITH next AS (
                      SELECT id FROM rides_schema.ride_outbox
                      WHERE available_at <= now() AND (lease_until IS NULL OR lease_until < now())
                      ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
                    )
                    UPDATE rides_schema.ride_outbox o
                    SET lease_id=?, lease_until=now()+interval '30 seconds', attempts=attempts+1
                    FROM next WHERE o.id=next.id RETURNING o.id, o.aggregate_key, o.payload
                    """, (rs, row) -> new Pending(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3)), lease);
            if (events.isEmpty()) return;
            Pending event = events.get(0);
            try {
                var record = new ProducerRecord<String, String>("ride.events", event.key(), event.payload());
                record.headers().add("SchemaVersion", "1".getBytes(StandardCharsets.US_ASCII));
                record.headers().add("EventID", event.id().toString().getBytes(StandardCharsets.US_ASCII));
                kafka.send(record).get(5, TimeUnit.SECONDS);
                jdbc.update("DELETE FROM rides_schema.ride_outbox WHERE id=? AND lease_id=?", event.id(), lease);
            } catch (Exception e) {
                jdbc.update("""
                        UPDATE rides_schema.ride_outbox SET lease_id=NULL, lease_until=NULL,
                        available_at=now()+interval '10 seconds' WHERE id=? AND lease_id=?
                        """, event.id(), lease);
                log.warn("Ride event {} remains pending after delivery failure", event.id());
                if (e instanceof InterruptedException) Thread.currentThread().interrupt();
                return;
            }
        }
    }
}
