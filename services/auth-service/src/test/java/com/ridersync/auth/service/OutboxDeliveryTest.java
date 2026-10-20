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
    @Test void deletionEmailRemainsQueuedAndRetriesWithTheSameDeliveryIdentity() throws Exception {
        var repository=mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka=mock(KafkaOperations.class);
        var mail=mock(RenderEmailDelivery.class); when(mail.supports("account.deleted")).thenReturn(true);
        var event=new OutboxEvent("account.deleted","{\"email\":\"deleted@example.com\"}");
        org.springframework.test.util.ReflectionTestUtils.setField(event,"id",java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAsc(anyList())).thenReturn(List.of(event));
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAsc()).thenReturn(List.of(event));
        var processor=new OutboxEventProcessor(repository,kafka); processor.setEmailDelivery(mail);
        doThrow(new IllegalStateException("provider offline")).doNothing().when(mail).send(event.getId(),event.getTopic(),event.getPayload());
        processor.processOutboxEvents(); assertFalse(event.getPublished()); assertEquals(1,event.getErrorCount());
        processor.processOutboxEvents(); assertTrue(event.getPublished());
        verify(mail,times(2)).send(event.getId(),event.getTopic(),event.getPayload()); verifyNoInteractions(kafka);
    }
    @Test
    void rejectedEmailDoesNotBlockOtherRequestsOrDuplicateAttempts() throws Exception {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        RenderEmailDelivery mail = mock(RenderEmailDelivery.class);
        when(mail.supports("otp.requested")).thenReturn(true);
        OutboxEvent first = new OutboxEvent("otp.requested", "{}");
        OutboxEvent second = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(first, "id", java.util.UUID.randomUUID());
        org.springframework.test.util.ReflectionTestUtils.setField(second, "id", java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAsc(anyList())).thenReturn(List.of(first, second));
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAsc()).thenReturn(List.of(first, second));
        doThrow(new IllegalStateException("provider rejected recipient")).when(mail).send(first.getId(), first.getTopic(), first.getPayload());
        OutboxEventProcessor processor = new OutboxEventProcessor(repository, kafka);
        processor.setEmailDelivery(mail);

        processor.processOutboxEvents();

        assertFalse(first.getPublished());
        assertEquals(1, first.getErrorCount());
        assertTrue(second.getPublished());
        verify(mail, times(1)).send(first.getId(), first.getTopic(), first.getPayload());
        verify(mail, times(1)).send(second.getId(), second.getTopic(), second.getPayload());
        verifyNoInteractions(kafka);
    }

    @Test
    void brokerFailureStillStopsLaterKafkaEvents() {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        OutboxEvent first = new OutboxEvent("user.created", "{}");
        OutboxEvent second = new OutboxEvent("user.updated", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(first, "id", java.util.UUID.randomUUID());
        org.springframework.test.util.ReflectionTestUtils.setField(second, "id", java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAsc()).thenReturn(List.of(first, second));
        when(kafka.send(anyString(), anyString(), any())).thenReturn(CompletableFuture.failedFuture(new IllegalStateException("broker offline")));

        new OutboxEventProcessor(repository, kafka).processOutboxEvents();

        assertFalse(first.getPublished());
        assertFalse(second.getPublished());
        verify(kafka, never()).send(eq("user.updated"), anyString(), any());
    }

    @Test
    void kafkaBacklogCannotStarveRenderOtpDelivery() throws Exception {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        RenderEmailDelivery mail = mock(RenderEmailDelivery.class);
        OutboxEvent identity = new OutboxEvent("user.created", "{}");
        OutboxEvent otp = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(identity, "id", java.util.UUID.randomUUID());
        org.springframework.test.util.ReflectionTestUtils.setField(otp, "id", java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAsc()).thenReturn(List.of(identity));
        when(repository.findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAsc(anyList())).thenReturn(List.of(otp));
        when(mail.supports("otp.requested")).thenReturn(true);
        when(kafka.send(anyString(), anyString(), any())).thenReturn(CompletableFuture.failedFuture(new IllegalStateException("broker offline")));
        OutboxEventProcessor processor = new OutboxEventProcessor(repository,kafka);
        processor.setEmailDelivery(mail);
        processor.processOutboxEvents();
        assertTrue(otp.getPublished());
        assertFalse(identity.getPublished());
        verify(mail).send(otp.getId(), otp.getTopic(), otp.getPayload());
    }
    @Test
    void renderEmailAcknowledgementIsRequiredBeforePublishing() throws Exception {
        OutboxEventRepository repository = mock(OutboxEventRepository.class);
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        RenderEmailDelivery mail = mock(RenderEmailDelivery.class);
        when(mail.supports("otp.requested")).thenReturn(true);
        OutboxEvent event = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(event, "id", java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAsc()).thenReturn(List.of(event));
        OutboxEventProcessor processor = new OutboxEventProcessor(repository, kafka);
        processor.setEmailDelivery(mail);
        doThrow(new IllegalStateException("provider unavailable")).when(mail).send(event.getId(), event.getTopic(), event.getPayload());
        processor.processOutboxEvents();
        assertFalse(event.getPublished());
        verifyNoInteractions(kafka);
        doNothing().when(mail).send(event.getId(), event.getTopic(), event.getPayload());
        processor.processOutboxEvents();
        assertTrue(event.getPublished());
    }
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
