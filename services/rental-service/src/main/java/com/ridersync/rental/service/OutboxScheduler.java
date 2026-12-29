package com.ridersync.rental.service;

import com.ridersync.rental.domain.OutboxEvent;
import com.ridersync.rental.repository.OutboxEventRepository;

import org.apache.kafka.clients.producer.ProducerRecord;
import org.springframework.data.domain.PageRequest;
import org.springframework.kafka.core.KafkaOperations;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import java.util.UUID;
import java.util.concurrent.TimeoutException;

import java.nio.charset.StandardCharsets;
import java.util.List;

@Service
public class OutboxScheduler {
    private static final int BATCH_SIZE = 50;

    private final OutboxEventRepository outboxEventRepository;
    private final KafkaOperations<String, String> kafkaTemplate;

    public OutboxScheduler(OutboxEventRepository outboxEventRepository, KafkaOperations<String, String> kafkaTemplate) {
        this.outboxEventRepository = outboxEventRepository;
        this.kafkaTemplate = kafkaTemplate;
    }

    // Each claim commits before broker I/O. A stopped worker's lease expires.
    @Scheduled(fixedDelay = 5000)
    public void processOutboxEvents() {
        List<OutboxEvent> events = outboxEventRepository.findByOrderByCreatedAtAscIdAsc(PageRequest.of(0, BATCH_SIZE));
        for (OutboxEvent event : events) {
            UUID lease = UUID.randomUUID();
            if (outboxEventRepository.claim(event.getId(), lease) == 0) break;
            String topic = "rental." + event.getAggregateType() + ".events";
            try {
                var record = new ProducerRecord<String, String>(topic, event.getAggregateId(), event.getPayload());
                record.headers().add("SchemaVersion", "1".getBytes(StandardCharsets.US_ASCII));
                record.headers().add("EventID", event.getId().toString().getBytes(StandardCharsets.US_ASCII));
                kafkaTemplate.send(record)
                        .get(5, java.util.concurrent.TimeUnit.SECONDS);
            } catch (TimeoutException pending) {
                // The broker may still accept this send. Keep ownership until expiry.
                break;
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                break;
            } catch (Exception e) {
                // Leave the row pending until delivery is confirmed. A crash
                // after acknowledgement may cause redelivery, never data loss.
                outboxEventRepository.release(event.getId(), lease);
                org.slf4j.LoggerFactory.getLogger(OutboxScheduler.class)
                        .warn("Outbox delivery failed for {}: {}", event.getId(), e.getClass().getSimpleName());
                break;
            }
            if (outboxEventRepository.acknowledge(event.getId(), lease) == 0) break;
        }
    }

}
