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
    void doesNotDeleteBeforeSuccessfulBrokerAcknowledgement() {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,String> kafka = mock(KafkaOperations.class);
        OutboxEvent event = new OutboxEvent("booking","booking-1","CREATED","{}");
        event.setId(java.util.UUID.randomUUID());
        when(repository.claim(any(), any())).thenReturn(1);
        when(repository.findByOrderByCreatedAtAscIdAsc(any())).thenReturn(List.of(event));
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String, String>>any())).thenReturn(CompletableFuture.failedFuture(new IllegalStateException("broker offline")));
        new OutboxScheduler(repository,kafka).processOutboxEvents();
        verify(repository,never()).acknowledge(any(), any());
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String, String>>any())).thenAnswer(invocation -> {
            ProducerRecord<String, String> sent = invocation.getArgument(0);
            assertEquals(event.getAggregateId(), sent.key());
            assertEquals("1", new String(sent.headers().lastHeader("SchemaVersion").value(), StandardCharsets.US_ASCII));
            assertEquals(event.getId().toString(), new String(sent.headers().lastHeader("EventID").value(), StandardCharsets.US_ASCII));
            verify(repository,never()).acknowledge(any(), any());
            return CompletableFuture.completedFuture(null);
        });
        new OutboxScheduler(repository,kafka).processOutboxEvents();
        verify(repository).acknowledge(eq(event.getId()), any());
    }

    @Test
    @SuppressWarnings("unchecked")
    void timedOutKafkaSendKeepsItsClaimUntilExpiry() throws Exception {
        var repository = mock(OutboxEventRepository.class);
        var event = new OutboxEvent("booking", "one", "CREATED", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(event, "id", java.util.UUID.randomUUID());
        when(repository.findByOrderByCreatedAtAscIdAsc(any())).thenReturn(List.of(event));
        when(repository.claim(any(), any())).thenReturn(1);
        KafkaOperations<String,String> kafka = mock(KafkaOperations.class);
        CompletableFuture<org.springframework.kafka.support.SendResult<String,String>> pending = mock(CompletableFuture.class);
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String,String>>any())).thenReturn(pending);
        when(pending.get(anyLong(), any())).thenThrow(new java.util.concurrent.TimeoutException());

        new OutboxScheduler(repository, kafka).processOutboxEvents();

        verify(repository, never()).acknowledge(any(), any());
        verify(repository, never()).release(any(), any());
    }
}
