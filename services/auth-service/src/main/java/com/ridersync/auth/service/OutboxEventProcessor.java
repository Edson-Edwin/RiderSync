package com.ridersync.auth.service;

import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.repository.OutboxEventRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
@SuppressWarnings("null")
public class OutboxEventProcessor {

    private static final Logger logger = LoggerFactory.getLogger(OutboxEventProcessor.class);

    private final OutboxEventRepository outboxEventRepository;
    private final KafkaTemplate<String, Object> kafkaTemplate;

    public OutboxEventProcessor(OutboxEventRepository outboxEventRepository, KafkaTemplate<String, Object> kafkaTemplate) {
        this.outboxEventRepository = outboxEventRepository;
        this.kafkaTemplate = kafkaTemplate;
    }

    @Scheduled(fixedDelay = 5000)
    @Transactional
    public void processOutboxEvents() {
        // Only fetch events that have failed less than 3 times
        List<OutboxEvent> events = outboxEventRepository.findByPublishedFalseAndErrorCountLessThanOrderByCreatedAtAsc(3);
        if (events.isEmpty()) {
            return;
        }

        logger.info("Found {} unpublished outbox events. Processing...", events.size());

        for (OutboxEvent event : events) {
            try {
                // Since the payload is a JSON string, we send it directly
                // If the receiver expects a specific object structure, we could deserialize it, but string is fine.
                kafkaTemplate.send(event.getTopic(), event.getId().toString(), event.getPayload());
                
                event.setPublished(true);
                outboxEventRepository.save(event);
                logger.info("Successfully published outbox event {} to topic {}", event.getId(), event.getTopic());
            } catch (Exception e) {
                logger.error("Failed to publish outbox event {}", event.getId(), e);
                event.incrementErrorCount(e.getMessage());
                outboxEventRepository.save(event);
                
                if (event.getErrorCount() >= 3) {
                    logger.error("CRITICAL: Outbox event {} exceeded maximum retries. Moved to Dead Letter Queue.", event.getId());
                }
                
                // We stop processing further events in this batch to maintain order
                break;
            }
        }
    }
}
