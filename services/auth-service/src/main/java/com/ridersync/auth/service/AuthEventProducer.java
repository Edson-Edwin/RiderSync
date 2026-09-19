package com.ridersync.auth.service;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.domain.OutboxEvent;
import com.ridersync.auth.repository.OutboxEventRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.HashMap;
import java.util.Map;

@Service
public class AuthEventProducer {

    private static final Logger logger = LoggerFactory.getLogger(AuthEventProducer.class);
    private static final String TOPIC_USER_CREATED = "user.created";

    private final OutboxEventRepository outboxEventRepository;
    private final ObjectMapper objectMapper;

    public AuthEventProducer(OutboxEventRepository outboxEventRepository, ObjectMapper objectMapper) {
        this.outboxEventRepository = outboxEventRepository;
        this.objectMapper = objectMapper;
    }

    public void sendUserCreatedEvent(User user) {
        Map<String, Object> event = new HashMap<>();
        event.put("userId", user.getId().toString());
        event.put("email", user.getEmail());
        event.put("fullName", user.getFullName());
        event.put("phoneNumber", user.getPhoneNumber());
        
        logger.info("Saving user.created event to Outbox for user {}", user.getId());
        try {
            String payload = objectMapper.writeValueAsString(event);
            OutboxEvent outboxEvent = new OutboxEvent(TOPIC_USER_CREATED, payload);
            outboxEventRepository.save(outboxEvent);
        } catch (Exception e) {
            logger.error("Failed to serialize outbox event", e);
            throw new RuntimeException("Could not serialize event", e);
        }
    }
}
