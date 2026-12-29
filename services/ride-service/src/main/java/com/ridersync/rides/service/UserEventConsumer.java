package com.ridersync.rides.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Service;

import java.util.Map;

@Service
@ConditionalOnProperty(name = "ridersync.user.created.listener.enabled", havingValue = "true")
public class UserEventConsumer {

    private static final Logger logger = LoggerFactory.getLogger(UserEventConsumer.class);

    @KafkaListener(topics = "user.created", groupId = "ride-service-group")
    public void consumeUserCreatedEvent(Map<String, Object> ignored) {
        // Diagnostic subscription only. Rides reads current profiles from Auth on demand.
        logger.debug("Received user.created event");
    }
}
