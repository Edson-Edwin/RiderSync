package com.ridersync.auth.service;

import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.repository.OutboxEventRepository;

import org.apache.kafka.clients.producer.ProducerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaOperations;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.util.List;

@Service
@SuppressWarnings("null")
public class OutboxEventProcessor {

    private static final Logger logger = LoggerFactory.getLogger(OutboxEventProcessor.class);

    private final OutboxEventRepository outboxEventRepository;
    private final KafkaOperations<String, Object> kafkaTemplate;
    private RenderEmailDelivery emailDelivery;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setEmailDelivery(RenderEmailDelivery emailDelivery) {
        this.emailDelivery = emailDelivery;
    }

    public OutboxEventProcessor(OutboxEventRepository outboxEventRepository, KafkaOperations<String, Object> kafkaTemplate) {
        this.outboxEventRepository = outboxEventRepository;
        this.kafkaTemplate = kafkaTemplate;
    }

    @Scheduled(fixedDelay = 5000)
    public void processOutboxEvents() {
        // Bound each batch and release the DB connection while waiting for Kafka.
        outboxEventRepository.discardExpiredCredentials();
        List<OutboxEvent> events = new java.util.ArrayList<>();
        if (emailDelivery != null) {
            // Email must not be starved by a backlog of unavailable Kafka events.
            events.addAll(outboxEventRepository.findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAsc(
                    List.of("otp.requested", "password.reset.requested", "security.login", "account.deleted")));
        }
        events.addAll(outboxEventRepository.findTop50ByPublishedFalseOrderByCreatedAtAsc());
        if (events.isEmpty()) {
            return;
        }

        logger.info("Found {} unpublished outbox events. Processing...", events.size());

        java.util.Set<java.util.UUID> attempted = new java.util.HashSet<>();
        for (OutboxEvent event : events) {
            if (Boolean.TRUE.equals(event.getPublished()) || !attempted.add(event.getId())) continue;
            boolean directEmail = emailDelivery != null && emailDelivery.supports(event.getTopic());
            try {
                // Since the payload is a JSON string, we send it directly
                // If the receiver expects a specific object structure, we could deserialize it, but string is fine.
                if (directEmail) {
                    emailDelivery.send(event.getId(), event.getTopic(), event.getPayload());
                } else {
                    var record = new ProducerRecord<String, Object>(event.getTopic(), event.getId().toString(), event.getPayload());
                    record.headers().add("SchemaVersion", "1".getBytes(StandardCharsets.US_ASCII));
                    record.headers().add("EventID", event.getId().toString().getBytes(StandardCharsets.US_ASCII));
                    kafkaTemplate.send(record)
                            .get(5, java.util.concurrent.TimeUnit.SECONDS);
                }
                
                event.setPublished(true);
                outboxEventRepository.save(event);
                logger.info("Successfully published outbox event {} to topic {}", event.getId(), event.getTopic());
            } catch (Exception e) {
                logger.warn("Delivery failed for outbox event {} ({})", event.getId(), e.getClass().getSimpleName());
                event.incrementErrorCount(e.getClass().getSimpleName());
                outboxEventRepository.save(event);
                
                // Keep failed events pending. Broker outages must not silently
                // exhaust a retry count and permanently abandon delivery.
                if (e instanceof InterruptedException) {
                    Thread.currentThread().interrupt();
                    break;
                }

                // Email requests are independent. One rejected recipient must not
                // block the remaining emails or Kafka events in this batch.
                if (directEmail) continue;
                // Preserve ordering for Kafka events when a broker send fails.
                break;
            }
        }
    }
}
