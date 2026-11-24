package com.ridersync.rides.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

public class TripScheduleTest {
    @Test public void comparesIntervalsAcrossOffsetsAndPreservesUnknowns() throws Exception {
        var json=new ObjectMapper();
        var event=json.readTree("""
                {"availability":"AVAILABLE","status":"PUBLISHED","start_at":"2026-12-12T10:00:00+05:30","end_at":"2026-12-12T12:30:00+05:30"}
                """);
        var ride=json.readTree("""
                {"availability":"AVAILABLE","status":"PLANNED","scheduled_at":"2026-12-12T05:00:00Z","estimated_return_at":"2026-12-12T10:00:00Z"}
                """);
        var rental=json.readTree("""
                {"availability":"AVAILABLE","status":"PENDING","start_at":"2026-12-12T05:30:00Z","end_at":"2026-12-12T06:00:00Z"}
                """);
        var checks=TripSchedule.review(event,ride,rental);
        var conflicts=checks.stream().filter(c->"CONFLICT".equals(c.level())).map(TripSchedule.Check::code).collect(Collectors.toSet());
        assertEquals(Set.of("PICKUP_AFTER_DEPARTURE","RETURN_BEFORE_RIDE_END","DEPARTURE_AFTER_EVENT_START","PICKUP_AFTER_EVENT_START","RETURN_BEFORE_EVENT_END"),conflicts);
        assertTrue(checks.stream().anyMatch(c->"RENTAL_PENDING".equals(c.code())));
        var unknown=TripSchedule.review(json.readTree("{\"availability\":\"INACCESSIBLE\"}"),
                json.readTree("{\"availability\":\"AVAILABLE\",\"departure_mode\":\"IMMEDIATE\"}"),null);
        assertEquals(Set.of("EVENT_UNAVAILABLE","DEPARTURE_UNKNOWN"),unknown.stream().map(TripSchedule.Check::code).collect(Collectors.toSet()));
        var cancelled=TripSchedule.review(json.readTree("{\"availability\":\"AVAILABLE\",\"status\":\"CANCELLED\"}"),null,
                json.readTree("{\"availability\":\"AVAILABLE\",\"status\":\"CANCELLED\"}"));
        assertEquals(Set.of("EVENT_CANCELLED","RENTAL_ENDED"),cancelled.stream().map(TripSchedule.Check::code).collect(Collectors.toSet()));
    }
}
