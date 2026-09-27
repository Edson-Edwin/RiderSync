package com.ridersync.rental.service;

import com.ridersync.rental.domain.OutboxEvent;
import com.ridersync.rental.repository.OutboxEventRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
public class OutboxScheduler {
    private static final int BATCH_SIZE = 50;

    private final OutboxEventRepository outboxEventRepository;
    private final KafkaTemplate<String, String> kafkaTemplate;

    public OutboxScheduler(OutboxEventRepository outboxEventRepository, KafkaTemplate<String, String> kafkaTemplate) {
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
        List<OutboxEvent> events = outboxEventRepository.findAll(PageRequest.of(0, BATCH_SIZE)).getContent();
        for (OutboxEvent event : events) {
            String topic = "rental." + event.getAggregateType() + ".events";
            kafkaTemplate.send(topic, event.getAggregateId(), event.getPayload());
            deleteEvent(event);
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
