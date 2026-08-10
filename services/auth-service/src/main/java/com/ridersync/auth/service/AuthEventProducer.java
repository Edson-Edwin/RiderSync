package com.ridersync.auth.service;

import com.ridersync.auth.domain.User;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

import java.util.HashMap;
import java.util.Map;

@Service
public class AuthEventProducer {

    private static final Logger logger = LoggerFactory.getLogger(AuthEventProducer.class);
    private static final String TOPIC_USER_CREATED = "user.created";

    private final KafkaTemplate<String, Object> kafkaTemplate;

    public AuthEventProducer(KafkaTemplate<String, Object> kafkaTemplate) {
        this.kafkaTemplate = kafkaTemplate;
    }

    public void sendUserCreatedEvent(User user) {
        Map<String, Object> event = new HashMap<>();
        event.put("userId", user.getId().toString());
        event.put("email", user.getEmail());
        event.put("fullName", user.getFullName());
        event.put("phoneNumber", user.getPhoneNumber());
        
        logger.info("Publishing user.created event to Kafka for user {}", user.getId());
        kafkaTemplate.send(TOPIC_USER_CREATED, user.getId().toString(), event);
    }
}
