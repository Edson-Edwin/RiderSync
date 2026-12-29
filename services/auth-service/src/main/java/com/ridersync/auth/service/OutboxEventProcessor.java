package com.ridersync.auth.service;

import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.repository.OutboxEventRepository;

import org.apache.kafka.clients.producer.ProducerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaOperations;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import java.util.UUID;
import java.util.concurrent.TimeoutException;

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
        List<OutboxEvent> events = new java.util.ArrayList<>();
        if (emailDelivery != null) {
            // Email must not be starved by a backlog of unavailable Kafka events.
            events.addAll(outboxEventRepository.findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAscIdAsc(
                    List.of("otp.requested", "password.reset.requested", "security.login", "account.deleted")));
        }
        events.addAll(outboxEventRepository.findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc());
        if (events.isEmpty()) {
            return;
        }

        logger.info("Found {} unpublished outbox events. Processing...", events.size());

        java.util.Set<java.util.UUID> attempted = new java.util.HashSet<>();
        for (OutboxEvent event : events) {
            if (Boolean.TRUE.equals(event.getPublished()) || !attempted.add(event.getId())) continue;
            boolean directEmail = emailDelivery != null && emailDelivery.supports(event.getTopic());
            UUID lease = UUID.randomUUID();
            if (outboxEventRepository.claim(event.getId(), lease) == 0) {
                if (directEmail) continue;
                break;
            }
            try {
                if (directEmail) {
                    emailDelivery.send(event.getId(), event.getTopic(), event.getPayload());
                } else {
                    var record = new ProducerRecord<String, Object>(event.getTopic(), event.getId().toString(), event.getPayload());
                    record.headers().add("SchemaVersion", "1".getBytes(StandardCharsets.US_ASCII));
                    record.headers().add("EventID", event.getId().toString().getBytes(StandardCharsets.US_ASCII));
                    kafkaTemplate.send(record)
                            .get(5, java.util.concurrent.TimeUnit.SECONDS);
                }
            } catch (TimeoutException pending) {
                logger.warn("Delivery acknowledgement still pending for {}", event.getId());
                break;
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                break;
            } catch (Exception failure) {
                // The email adapter supplies sanitized provider diagnostics.
                String detail = directEmail && failure instanceof IllegalStateException
                        ? failure.getMessage() : failure.getClass().getSimpleName();
                logger.warn("Delivery failed for {}: {}", event.getId(), detail);
                outboxEventRepository.release(event.getId(), lease, detail);
                if (directEmail) continue;
                break;
            }
            if (outboxEventRepository.acknowledge(event.getId(), lease) == 0) break;
            logger.info("Published event {} to {}", event.getId(), event.getTopic());
        }
    }
}
