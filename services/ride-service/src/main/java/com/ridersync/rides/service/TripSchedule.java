package com.ridersync.rides.service;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** Compare source instants without guessing travel times, pickup readiness or event end times. */
public final class TripSchedule {
    public record Check(String code, String level, String message) {}
    private TripSchedule() {}

    public static List<Check> review(JsonNode event, JsonNode ride, JsonNode rental) {
        List<Check> checks = new ArrayList<>();
        if (!available(event)) {
            checks.add(new Check("EVENT_UNAVAILABLE","CHECK","Event details are unavailable. Review your ride and rental separately."));
            event=null;
        }
        if (ride!=null && !available(ride)) {
            checks.add(new Check("RIDE_UNAVAILABLE","CHECK","The linked ride cannot currently be checked."));
            ride=null;
        }
        if (rental!=null && !available(rental)) {
            checks.add(new Check("RENTAL_UNAVAILABLE","CHECK","The linked booking cannot currently be checked."));
            rental=null;
        }
        if (Set.of("CANCELLED","DELETED").contains(status(event))) {
            checks.add(new Check("EVENT_CANCELLED","CHECK","The event was cancelled. Your ride and rental have separate cancellation terms."));
            event=null;
        }
        if ("CANCELLED".equals(status(ride))) {
            checks.add(new Check("RIDE_CANCELLED","CHECK","The ride was cancelled. Check your event attendance and rental separately."));
            ride=null;
        }
        if (Set.of("CANCELLED","EXPIRED","REJECTED").contains(status(rental))) {
            checks.add(new Check("RENTAL_ENDED","CHECK","This booking no longer provides a bike for the trip."));
            rental=null;
        } else if ("COMPLETED".equals(status(rental))) {
            checks.add(new Check("RENTAL_COMPLETED","INFO","This rental has already been completed."));
            rental=null;
        } else if ("PENDING".equals(status(rental))) {
            checks.add(new Check("RENTAL_PENDING","CHECK","The rental request is awaiting confirmation."));
        }
        Instant start=time(event,"start_at"),end=time(event,"end_at"),departure=time(ride,"scheduled_at"),
                plannedReturn=time(ride,"estimated_return_at"),pickup=time(rental,"start_at"),due=time(rental,"end_at");
        if (ride!=null && departure==null)
            checks.add(new Check("DEPARTURE_UNKNOWN","CHECK","The ride has no fixed departure time. Confirm it with the leader."));
        if (later(pickup,departure))
            checks.add(new Check("PICKUP_AFTER_DEPARTURE","CONFLICT","The booking starts after the ride departs."));
        else if (pickup!=null && pickup.equals(departure))
            checks.add(new Check("PICKUP_AT_DEPARTURE","CHECK","Pickup and departure are at the same time. Check the handover and travel time."));
        if (due!=null && departure!=null && !due.isAfter(departure))
            checks.add(new Check("RETURN_BY_DEPARTURE","CONFLICT","The bike is due back by the ride’s departure."));
        else if (later(plannedReturn,due))
            checks.add(new Check("RETURN_BEFORE_RIDE_END","CONFLICT","The ride’s planned return is after the rental deadline."));
        if (later(departure,start))
            checks.add(new Check("DEPARTURE_AFTER_EVENT_START","CONFLICT","The ride departs after the event begins."));
        if (later(pickup,start))
            checks.add(new Check("PICKUP_AFTER_EVENT_START","CONFLICT","The booking starts after the event begins."));
        if (later(end,due))
            checks.add(new Check("RETURN_BEFORE_EVENT_END","CONFLICT","The bike is due back before the event ends."));
        else if (event!=null && rental!=null && end==null)
            checks.add(new Check("EVENT_END_UNKNOWN","CHECK","The event has no published end time to compare with the rental return."));
        if (ride!=null && rental!=null)
            checks.add(new Check("TRANSFER_TIME","INFO","Allow time for the bike handover and travel to the meeting point."));
        return List.copyOf(checks);
    }

    private static boolean later(Instant a,Instant b) { return a!=null && b!=null && a.isAfter(b); }
    private static boolean available(JsonNode leg) { return leg!=null && "AVAILABLE".equals(leg.path("availability").asText()); }
    private static String status(JsonNode leg) { return leg==null?"":leg.path("status").asText(""); }
    private static Instant time(JsonNode leg,String field) {
        if (leg==null || !leg.path(field).isTextual()) return null;
        try { return OffsetDateTime.parse(leg.get(field).asText()).toInstant(); }
        catch (DateTimeParseException invalid) {return null;}
    }
}
