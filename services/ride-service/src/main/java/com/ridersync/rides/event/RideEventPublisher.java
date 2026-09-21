package com.ridersync.rides.event;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Component;

import java.util.UUID;

@Component
@SuppressWarnings("null")
public class RideEventPublisher {

    private static final Logger log = LoggerFactory.getLogger(RideEventPublisher.class);
    private final KafkaTemplate<String, String> kafkaTemplate;

    public RideEventPublisher(KafkaTemplate<String, String> kafkaTemplate) {
        this.kafkaTemplate = kafkaTemplate;
    }

    public void publishRideCreated(UUID rideId, UUID creatorId, String title) {
        String payload = String.format("{\"eventType\":\"RIDE_CREATED\",\"rideId\":\"%s\",\"creatorId\":\"%s\",\"title\":\"%s\"}",
                rideId, creatorId, title);
        sendEvent("ride.events", rideId.toString(), payload);
    }

    public void publishRideStatusChanged(UUID rideId, String newStatus) {
        String payload = String.format("{\"eventType\":\"RIDE_STATUS_CHANGED\",\"rideId\":\"%s\",\"status\":\"%s\"}",
                rideId, newStatus);
        sendEvent("ride.events", rideId.toString(), payload);
    }

    public void publishParticipantJoined(UUID rideId, UUID userId) {
        String payload = String.format("{\"eventType\":\"PARTICIPANT_JOINED\",\"rideId\":\"%s\",\"userId\":\"%s\"}",
                rideId, userId);
        sendEvent("ride.events", rideId.toString(), payload);
    }

    private void sendEvent(String topic, String key, String message) {
        try {
            kafkaTemplate.send(topic, key, message);
            log.info("Published event to topic '{}' [key={}]: {}", topic, key, message);
        } catch (Exception e) {
            log.warn("Failed to publish Kafka event to topic '{}'. Kafka might be starting. Error: {}", topic, e.getMessage());
        }
    }
}
