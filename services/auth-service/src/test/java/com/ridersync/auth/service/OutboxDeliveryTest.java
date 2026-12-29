package com.ridersync.auth.service;

import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.repository.OutboxEventRepository;

import org.apache.kafka.clients.producer.ProducerRecord;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.springframework.kafka.core.KafkaOperations;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OutboxDeliveryTest {
    private OutboxEventRepository availableRepository() {
        var repository = mock(OutboxEventRepository.class);
        when(repository.claim(any(), any())).thenReturn(1);
        when(repository.acknowledge(any(), any())).thenReturn(1);
        return repository;
    }

    @Test void deletionEmailRemainsQueuedAndRetriesWithTheSameDeliveryIdentity() throws Exception {
        var repository = availableRepository();
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka=mock(KafkaOperations.class);
        var mail=mock(RenderEmailDelivery.class); when(mail.supports("account.deleted")).thenReturn(true);
        var event=new OutboxEvent("account.deleted","{\"email\":\"deleted@example.com\"}");
        org.springframework.test.util.ReflectionTestUtils.setField(event,"id",java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAscIdAsc(anyList())).thenReturn(List.of(event));
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc()).thenReturn(List.of(event));
        var processor=new OutboxEventProcessor(repository,kafka); processor.setEmailDelivery(mail);
        doThrow(new IllegalStateException("provider offline")).doNothing().when(mail).send(event.getId(),event.getTopic(),event.getPayload());
        processor.processOutboxEvents(); verify(repository, never()).acknowledge(eq(event.getId()), any()); verify(repository).release(eq(event.getId()), any(), anyString());
        processor.processOutboxEvents(); verify(repository).acknowledge(eq(event.getId()), any());
        verify(mail,times(2)).send(event.getId(),event.getTopic(),event.getPayload()); verifyNoInteractions(kafka);
    }
    @Test
    void rejectedEmailDoesNotBlockOtherRequestsOrDuplicateAttempts() throws Exception {
        OutboxEventRepository repository = availableRepository();
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        RenderEmailDelivery mail = mock(RenderEmailDelivery.class);
        when(mail.supports("otp.requested")).thenReturn(true);
        OutboxEvent first = new OutboxEvent("otp.requested", "{}");
        OutboxEvent second = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(first, "id", java.util.UUID.randomUUID());
        org.springframework.test.util.ReflectionTestUtils.setField(second, "id", java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAscIdAsc(anyList())).thenReturn(List.of(first, second));
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc()).thenReturn(List.of(first, second));
        doThrow(new IllegalStateException("provider rejected recipient")).when(mail).send(first.getId(), first.getTopic(), first.getPayload());
        OutboxEventProcessor processor = new OutboxEventProcessor(repository, kafka);
        processor.setEmailDelivery(mail);

        processor.processOutboxEvents();

        verify(repository, never()).acknowledge(eq(first.getId()), any());
        verify(repository).release(eq(first.getId()), any(), anyString());
        verify(repository).acknowledge(eq(second.getId()), any());
        verify(mail, times(1)).send(first.getId(), first.getTopic(), first.getPayload());
        verify(mail, times(1)).send(second.getId(), second.getTopic(), second.getPayload());
        verifyNoInteractions(kafka);
    }

    @Test
    void brokerFailureStillStopsLaterKafkaEvents() {
        OutboxEventRepository repository = availableRepository();
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        OutboxEvent first = new OutboxEvent("user.created", "{}");
        OutboxEvent second = new OutboxEvent("user.updated", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(first, "id", java.util.UUID.randomUUID());
        org.springframework.test.util.ReflectionTestUtils.setField(second, "id", java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc()).thenReturn(List.of(first, second));
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String, Object>>any())).thenReturn(CompletableFuture.failedFuture(new IllegalStateException("broker offline")));

        new OutboxEventProcessor(repository, kafka).processOutboxEvents();

        verify(repository, never()).acknowledge(eq(first.getId()), any());
        verify(repository, never()).acknowledge(eq(second.getId()), any());
        verify(kafka, never()).send(ArgumentMatchers.<ProducerRecord<String, Object>>argThat(r -> "user.updated".equals(r.topic())));
    }

    @Test
    void kafkaBacklogCannotStarveRenderOtpDelivery() throws Exception {
        OutboxEventRepository repository = availableRepository();
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        RenderEmailDelivery mail = mock(RenderEmailDelivery.class);
        OutboxEvent identity = new OutboxEvent("user.created", "{}");
        OutboxEvent otp = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(identity, "id", java.util.UUID.randomUUID());
        org.springframework.test.util.ReflectionTestUtils.setField(otp, "id", java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc()).thenReturn(List.of(identity));
        when(repository.findTop50ByPublishedFalseAndTopicInOrderByCreatedAtAscIdAsc(anyList())).thenReturn(List.of(otp));
        when(mail.supports("otp.requested")).thenReturn(true);
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String, Object>>any())).thenReturn(CompletableFuture.failedFuture(new IllegalStateException("broker offline")));
        OutboxEventProcessor processor = new OutboxEventProcessor(repository,kafka);
        processor.setEmailDelivery(mail);
        processor.processOutboxEvents();
        verify(repository).acknowledge(eq(otp.getId()), any());
        verify(repository, never()).acknowledge(eq(identity.getId()), any());
        verify(mail).send(otp.getId(), otp.getTopic(), otp.getPayload());
    }
    @Test
    void renderEmailAcknowledgementIsRequiredBeforePublishing() throws Exception {
        OutboxEventRepository repository = availableRepository();
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        RenderEmailDelivery mail = mock(RenderEmailDelivery.class);
        when(mail.supports("otp.requested")).thenReturn(true);
        OutboxEvent event = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(event, "id", java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc()).thenReturn(List.of(event));
        OutboxEventProcessor processor = new OutboxEventProcessor(repository, kafka);
        processor.setEmailDelivery(mail);
        doThrow(new IllegalStateException("provider unavailable")).when(mail).send(event.getId(), event.getTopic(), event.getPayload());
        processor.processOutboxEvents();
        verify(repository, never()).acknowledge(eq(event.getId()), any());
        verifyNoInteractions(kafka);
        doNothing().when(mail).send(event.getId(), event.getTopic(), event.getPayload());
        processor.processOutboxEvents();
        verify(repository).acknowledge(eq(event.getId()), any());
    }
    @Test
    void retainsEventWhenBrokerRejectsDeliveryAsynchronously() {
        OutboxEventRepository repository = availableRepository();
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        OutboxEvent event = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(event,"id",java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc()).thenReturn(List.of(event));
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String, Object>>any())).thenReturn(CompletableFuture.failedFuture(new IllegalStateException("broker offline")));
        new OutboxEventProcessor(repository,kafka).processOutboxEvents();
        verify(repository, never()).acknowledge(eq(event.getId()), any());
        verify(repository).release(eq(event.getId()), any(), anyString());
    }

    @Test
    void publishesOnlyAfterAcknowledgement() {
        OutboxEventRepository repository = availableRepository();
        @SuppressWarnings("unchecked") KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        OutboxEvent event = new OutboxEvent("otp.requested", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(event,"id",java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc()).thenReturn(List.of(event));
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String, Object>>any())).thenAnswer(invocation -> {
            ProducerRecord<String, Object> sent = invocation.getArgument(0);
            assertEquals(event.getId().toString(), sent.key());
            assertEquals("1", new String(sent.headers().lastHeader("SchemaVersion").value(), StandardCharsets.US_ASCII));
            assertEquals(event.getId().toString(), new String(sent.headers().lastHeader("EventID").value(), StandardCharsets.US_ASCII));
            verify(repository, never()).acknowledge(eq(event.getId()), any());
            return CompletableFuture.completedFuture(null);
        });
        new OutboxEventProcessor(repository,kafka).processOutboxEvents();
        verify(repository).acknowledge(eq(event.getId()), any());
    }

    @Test
    @SuppressWarnings("unchecked")
    void timedOutKafkaSendKeepsItsClaimUntilExpiry() throws Exception {
        var repository = mock(OutboxEventRepository.class);
        var event = new OutboxEvent("user.created", "{}");
        org.springframework.test.util.ReflectionTestUtils.setField(event, "id", java.util.UUID.randomUUID());
        when(repository.findTop50ByPublishedFalseOrderByCreatedAtAscIdAsc()).thenReturn(List.of(event));
        when(repository.claim(any(), any())).thenReturn(1);
        KafkaOperations<String,Object> kafka = mock(KafkaOperations.class);
        CompletableFuture<org.springframework.kafka.support.SendResult<String,Object>> pending = mock(CompletableFuture.class);
        when(kafka.send(ArgumentMatchers.<ProducerRecord<String,Object>>any())).thenReturn(pending);
        when(pending.get(anyLong(), any())).thenThrow(new java.util.concurrent.TimeoutException());

        new OutboxEventProcessor(repository, kafka).processOutboxEvents();

        verify(repository, never()).acknowledge(any(), any());
        verify(repository, never()).release(any(), any(), anyString());
    }
}
