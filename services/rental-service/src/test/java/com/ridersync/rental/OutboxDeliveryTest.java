package com.ridersync.rental;

import com.ridersync.rental.domain.OutboxEvent;
import com.ridersync.rental.repository.OutboxEventRepository;
import com.ridersync.rental.service.OutboxScheduler;

import org.apache.kafka.clients.producer.ProducerRecord;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.springframework.kafka.core.KafkaOperations;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OutboxDeliveryTest {
    @Test
    void targetsTheRecipientAndRetainsTheSameNoticeUntilKafkaAcknowledgesIt() {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,String> kafka = mock(KafkaOperations.class);
        var notice = mock(OutboxEventRepository.Notice.class);
        var id = java.util.UUID.randomUUID();
        var recipient = java.util.UUID.randomUUID();
        var payload = "{\"notice_id\":\"" + id + "\"}";
        when(notice.getId()).thenReturn(id);
        when(notice.getRecipient()).thenReturn(recipient);
        when(notice.getPayload()).thenReturn(payload);
        when(repository.pendingNotices()).thenReturn(List.of(notice));
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String, String>>argThat(record ->
                "operational.notice".equals(record.topic()) && recipient.toString().equals(record.key())
                && payload.equals(record.value()) && id.toString().equals(
                    new String(record.headers().lastHeader("EventID").value(), StandardCharsets.US_ASCII)))))
                .thenReturn(CompletableFuture.failedFuture(new IllegalStateException("unavailable")))
                .thenReturn(CompletableFuture.completedFuture(null));
        var relay = new OutboxScheduler(repository,kafka);
        relay.processOutboxEvents();
        verify(repository,never()).acknowledgeNotice(any());
        relay.processOutboxEvents();
        verify(repository).acknowledgeNotice(id);
    }

    @Test
    void doesNotDeleteBeforeSuccessfulBrokerAcknowledgement() {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,String> kafka = mock(KafkaOperations.class);
        OutboxEvent event = new OutboxEvent("booking","booking-1","CREATED","{}");
        event.setId(java.util.UUID.randomUUID());
        when(repository.findByOrderByCreatedAtAsc(any())).thenReturn(List.of(event));
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String, String>>any())).thenReturn(CompletableFuture.failedFuture(new IllegalStateException("broker offline")));
        new OutboxScheduler(repository,kafka).processOutboxEvents();
        verify(repository,never()).delete(any());
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String, String>>any())).thenAnswer(invocation -> {
            ProducerRecord<String, String> sent = invocation.getArgument(0);
            assertEquals(event.getAggregateId(), sent.key());
            assertEquals("1", new String(sent.headers().lastHeader("SchemaVersion").value(), StandardCharsets.US_ASCII));
            assertEquals(event.getId().toString(), new String(sent.headers().lastHeader("EventID").value(), StandardCharsets.US_ASCII));
            verify(repository,never()).delete(any());
            return CompletableFuture.completedFuture(null);
        });
        new OutboxScheduler(repository,kafka).processOutboxEvents();
        verify(repository).delete(event);
    }
}
