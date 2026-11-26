package com.ridersync.rental.service;

import com.ridersync.rental.domain.OutboxEvent;
import com.ridersync.rental.repository.OutboxEventRepository;

import org.apache.kafka.clients.producer.ProducerRecord;
import org.springframework.data.domain.PageRequest;
import org.springframework.kafka.core.KafkaOperations;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.util.List;

@Service
public class OutboxScheduler {
    private static final int BATCH_SIZE = 50;

    @org.springframework.beans.factory.annotation.Value("${NOTICE_TRANSPORT:kafka}")
    private String noticeTransport = "kafka";

    private final OutboxEventRepository outboxEventRepository;
    private final KafkaOperations<String, String> kafkaTemplate;

    public OutboxScheduler(OutboxEventRepository outboxEventRepository, KafkaOperations<String, String> kafkaTemplate) {
        this.outboxEventRepository = outboxEventRepository;
        this.kafkaTemplate = kafkaTemplate;
    }

    /**
     * Processes outbox events in bounded batches of {@value BATCH_SIZE}.
     *
     * Key changes from original:
     * 1. No @Transactional on this method — the original design held a single DB
     *    connection open across ALL Kafka sends (which are network I/O). Under load
     *    this would exhaust the HikariCP connection pool. Each delete is now its own
     *    small transaction (see deleteEvent below).
     * 2. Paginated query instead of findAll() — prevents loading an unbounded
     *    number of rows into heap memory in a single scheduler tick.
     */
    @Scheduled(fixedDelay = 5000)
    public void processOutboxEvents() {
        if (!"shared-db".equals(noticeTransport)) {
            publishNotices();
        }
        List<OutboxEvent> events = outboxEventRepository.findByOrderByCreatedAtAsc(PageRequest.of(0, BATCH_SIZE));
        for (OutboxEvent event : events) {
            String topic = "rental." + event.getAggregateType() + ".events";
            try {
                kafkaTemplate.send(record(topic, event.getAggregateId(), event.getId(), event.getPayload()))
                        .get(5, java.util.concurrent.TimeUnit.SECONDS);
                deleteEvent(event);
            } catch (Exception e) {
                // Leave the row pending until delivery is confirmed. A crash
                // after acknowledgement may cause redelivery, never data loss.
                if (e instanceof InterruptedException) { Thread.currentThread().interrupt(); }
                org.slf4j.LoggerFactory.getLogger(OutboxScheduler.class)
                        .warn("Outbox delivery failed for {}: {}", event.getId(), e.getClass().getSimpleName());
                break;
            }
        }
    }

    private static ProducerRecord<String, String> record(String topic, String key, java.util.UUID id, String payload) {
        var record = new ProducerRecord<>(topic, key, payload);
        record.headers().add("SchemaVersion", "1".getBytes(StandardCharsets.US_ASCII));
        record.headers().add("EventID", id.toString().getBytes(StandardCharsets.US_ASCII));
        return record;
    }

    private void publishNotices() {
        for (var notice : outboxEventRepository.pendingNotices()) {
            try {
                kafkaTemplate.send(record("operational.notice", notice.getRecipient().toString(), notice.getId(), notice.getPayload()))
                        .get(5, java.util.concurrent.TimeUnit.SECONDS);
                outboxEventRepository.acknowledgeNotice(notice.getId());
            } catch (Exception e) {
                if (e instanceof InterruptedException) Thread.currentThread().interrupt();
                org.slf4j.LoggerFactory.getLogger(OutboxScheduler.class)
                        .warn("Operational notice {} remains pending after {}", notice.getId(), e.getClass().getSimpleName());
                return;
            }
        }
    }

    /**
     * Deletes a single outbox event in its own short transaction.
     * Keeping delete scope tight ensures DB connections are released immediately
     * after each deletion rather than being held for the full batch duration.
     */
    @Transactional
    public void deleteEvent(OutboxEvent event) {
        outboxEventRepository.delete(event);
    }
}
