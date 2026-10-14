package com.ridersync.auth.service;

import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.repository.OutboxEventRepository;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.core.KafkaOperations;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class OutboxDeliveryTest {
    @Test
    void retainsEventWhenBrokerRejectsDeliveryAsynchronously() {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        OutboxEvent event = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(event,"id",java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAsc()).thenReturn(List.of(event));
        when(kafka.send(anyString(), nullable(String.class), any())).thenReturn(CompletableFuture.failedFuture(new IllegalStateException("broker offline")));
        new OutboxEventProcessor(repository,kafka).processOutboxEvents();
        assertFalse(event.getPublished());
        assertEquals(1,event.getErrorCount());
        verify(repository).save(event);
    }

    @Test
    void publishesOnlyAfterAcknowledgement() {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        OutboxEvent event = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(event,"id",java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAsc()).thenReturn(List.of(event));
        when(kafka.send(anyString(), nullable(String.class), any())).thenAnswer(invocation -> {
            assertFalse(event.getPublished());
            verify(repository,never()).save(any());
            return CompletableFuture.completedFuture(null);
        });
        new OutboxEventProcessor(repository,kafka).processOutboxEvents();
        assertTrue(event.getPublished());
    }
}
