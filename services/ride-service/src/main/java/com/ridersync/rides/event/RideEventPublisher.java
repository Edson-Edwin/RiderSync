package com.ridersync.rides.event;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** Enqueue in the ride transaction: rollback removes both the mutation and its event. */
@Component
@Transactional(propagation = Propagation.MANDATORY)
public class RideEventPublisher {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public RideEventPublisher(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public void publishRideCreated(UUID rideId, UUID creatorId, String title) {
        enqueue(rideId, Map.of("eventType", "RIDE_CREATED", "rideId", rideId, "creatorId", creatorId, "title", title));
    }

    public void publishPlanChanged(UUID rideId,UUID actor,java.util.List<com.ridersync.rides.service.RidePlanSnapshot.Change> changes) {
        try {
            jdbc.queryForObject("SELECT rides_schema.publish_plan_update(?,?,'PLAN_CHANGED',?::jsonb)",
                    Long.class,rideId,actor,json.writeValueAsString(changes));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot serialize ride update",e);
        }
    }

    public void publishRideStatusChanged(UUID rideId, String status) {
        enqueue(rideId, Map.of("eventType", "RIDE_STATUS_CHANGED", "rideId", rideId, "status", status));
    }

    public void publishParticipantJoined(UUID rideId, UUID userId) {
        enqueue(rideId, Map.of("eventType", "PARTICIPANT_JOINED", "rideId", rideId, "userId", userId));
    }

    private void enqueue(UUID rideId, Map<String, Object> fields) {
        UUID id = UUID.randomUUID();
        Map<String, Object> event = new LinkedHashMap<>(fields);
        event.put("eventId", id);
        try {
            jdbc.update("INSERT INTO rides_schema.ride_outbox (id, aggregate_key, payload) VALUES (?, ?, ?)",
                    id, rideId.toString(), json.writeValueAsString(event));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot serialize ride event", e);
        }
    }
}
