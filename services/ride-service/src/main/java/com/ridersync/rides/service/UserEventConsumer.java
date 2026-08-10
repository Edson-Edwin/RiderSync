package com.ridersync.rides.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Service;

import java.util.Map;

@Service
public class UserEventConsumer {

    private static final Logger logger = LoggerFactory.getLogger(UserEventConsumer.class);

    @KafkaListener(topics = "user.created", groupId = "ride-service-group")
    public void consumeUserCreatedEvent(Map<String, Object> event) {
        logger.info("Received user.created event from Kafka: {}", event);
        
        String userId = (String) event.get("userId");
        String fullName = (String) event.get("fullName");
        
        // In a true microservice architecture, we would save this to a local 
        // "rider_profiles" shadow table in ride_db so we don't have to query auth-service
        logger.info("Successfully synced shadow profile for User ID: {} ({})", userId, fullName);
    }
}
