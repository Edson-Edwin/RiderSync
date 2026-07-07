package com.ridersync.rides.service;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

/** Compare a fixed projection per rider. Never persist the original times, locations or status text. */
record TripFingerprints(byte[] event,byte[] ride,byte[] rental) {
    static final TripFingerprints EMPTY=new TripFingerprints(null,null,null);
    private static final List<String> EVENT_FIELDS=List.of("start_at","end_at","venue","status","rsvp_status");
    private static final List<String> RIDE_FIELDS=List.of("departure_mode","scheduled_at","meeting_point","estimated_return_at","status");
    private static final List<String> RENTAL_FIELDS=List.of("start_at","end_at","pickup_location","status");

    TripFingerprints observe(UUID user,ObjectNode currentEvent,ObjectNode currentRide,ObjectNode currentRental) {
        return new TripFingerprints(digest(user,currentEvent,EVENT_FIELDS,event),digest(user,currentRide,RIDE_FIELDS,ride),
                digest(user,currentRental,RENTAL_FIELDS,rental));
    }

    private static byte[] digest(UUID user,ObjectNode source,List<String> fields,byte[] previous) {
        if(source==null) return null; // The rider explicitly unlinked this item.
        if(!"AVAILABLE".equals(source.path("availability").asText())) return previous;
        var values=JsonNodeFactory.instance.arrayNode().add(user.toString()).add(source.path("id").asText());
        for(String field:fields) {
            var value=source.get(field);
            values.add(value==null||value.isNull()?null:value.asText());
        }
        try {
            return MessageDigest.getInstance("SHA-256").digest(values.toString().getBytes(StandardCharsets.UTF_8));
        } catch(NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is unavailable",e);
        }
    }

    List<TripSchedule.Check> changes(TripFingerprints current) {
        var checks=new ArrayList<TripSchedule.Check>(3);
        changed(checks,event,current.event,"EVENT_CHANGED","Event details changed since you saved this trip. Review the current schedule, venue and RSVP.");
        changed(checks,ride,current.ride,"RIDE_CHANGED","Ride details changed since you saved this trip. Review the current meeting point, times and status.");
        changed(checks,rental,current.rental,"RENTAL_CHANGED","Rental details changed since you saved this trip. Review the current pickup, return and booking status.");
        return checks;
    }
    private static void changed(List<TripSchedule.Check> checks,byte[] previous,byte[] current,String code,String message) {
        if(previous!=null && current!=null && !Arrays.equals(previous,current)) checks.add(new TripSchedule.Check(code,"CHECK",message));
    }
}
