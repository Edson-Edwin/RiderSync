package com.ridersync.rental;

import com.ridersync.rental.domain.OutboxEvent;
import com.ridersync.rental.repository.OutboxEventRepository;
import com.ridersync.rental.service.OutboxScheduler;
import org.junit.jupiter.api.Test;
import org.springframework.kafka.core.KafkaOperations;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class OutboxDeliveryTest {
    @Test
    void doesNotDeleteBeforeSuccessfulBrokerAcknowledgement() {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,String> kafka = mock(KafkaOperations.class);
        OutboxEvent event = new OutboxEvent("booking","booking-1","CREATED","{}");
        when(repository.findByOrderByCreatedAtAsc(any())).thenReturn(List.of(event));
        when(kafka.send(anyString(),anyString(),anyString())).thenReturn(CompletableFuture.failedFuture(new IllegalStateException("broker offline")));
        new OutboxScheduler(repository,kafka).processOutboxEvents();
        verify(repository,never()).delete(any());
        when(kafka.send(anyString(),anyString(),anyString())).thenAnswer(invocation -> {
            verify(repository,never()).delete(any());
            return CompletableFuture.completedFuture(null);
        });
        new OutboxScheduler(repository,kafka).processOutboxEvents();
        verify(repository).delete(event);
    }
}
