package com.ridersync.rides.client;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.time.ZonedDateTime;
import java.time.format.DateTimeParseException;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Personalize reads using the original caller only; origins are trusted deployment configuration. */
@Component
public class EventTripSources {
    private static final int MAX_BYTES=524288;
    private final URI events,rentals;
    private final ObjectMapper json;
    public record EventSource(UUID creatorId,ObjectNode leg) {}
    private record Read(String availability,JsonNode data) {}

    public EventTripSources(@Value("${event-trip.event-url:http://event-service:8090}") String events,
                            @Value("${event-trip.rental-url:http://rental-service:8080}") String rentals,ObjectMapper json) {
        this.events=origin(events); this.rentals=origin(rentals); this.json=json;
    }

    public EventSource event(UUID eventId,String authorization) {
        var response=read(events,"/api/v1/events/"+eventId,authorization);
        var leg=leg(eventId,response.availability());
        if(response.data()==null) return new EventSource(null,leg);
        var data=response.data();
        UUID creator=id(data.path("creator_id"));
        if(!eventId.equals(id(data.path("id"))) || creator==null || !data.path("status").isTextual())
            return new EventSource(null,leg(eventId,"UNAVAILABLE"));
        put(leg,"title",data.get("title")); put(leg,"status",data.get("status"));
        put(leg,"rsvp_status",data.get("rsvp_status")); put(leg,"venue",data.path("location").get("location_name"));
        instant(leg,"start_at",data.get("start_at")); instant(leg,"end_at",data.get("end_at"));
        instant(leg,"updated_at",data.get("updated_at")); instant(leg,"venue_changed_at",data.get("venue_changed_at"));
        return new EventSource(creator,leg);
    }

    public ObjectNode rental(UUID bookingId,UUID rider,String authorization) {
        var response=read(rentals,"/api/v1/rent/bookings/"+bookingId,authorization);
        var leg=leg(bookingId,response.availability());
        if(response.data()==null) return leg;
        var data=response.data();
        if(!bookingId.equals(id(data.path("id"))) || !data.path("status").isTextual()) return leg(bookingId,"UNAVAILABLE");
        // Booking detail is also readable by the listing owner. Only the renter
        // may attach it to their private itinerary.
        UUID renter=id(either(data,"renterUserId","renter_user_id"));
        if(renter==null || !renter.equals(rider)) return leg(bookingId,"INACCESSIBLE");
        put(leg,"title",either(data,"bikeTitle","bike_title")); put(leg,"status",data.get("status"));
        instant(leg,"start_at",either(data,"startTime","start_time")); instant(leg,"end_at",either(data,"endTime","end_time"));
        put(leg,"pickup_location",either(data,"pickupAddress","pickup_address"));
        return leg;
    }

    private static URI origin(String value) {
        var uri=URI.create(value);
        if(!Set.of("http","https").contains(uri.getScheme()) || uri.getHost()==null || uri.getRawUserInfo()!=null
                || uri.getRawQuery()!=null || uri.getRawFragment()!=null || !Set.of("","/").contains(uri.getRawPath()))
            throw new IllegalArgumentException("Event trip sources require an HTTP service origin.");
        return uri;
    }

    private Read read(URI origin,String path,String authorization) {
        if(authorization==null || !authorization.startsWith("Bearer ")) return new Read("INACCESSIBLE",null);
        HttpURLConnection connection=null;
        try {
            connection=(HttpURLConnection)origin.resolve(path).toURL().openConnection();
            connection.setRequestMethod("GET");
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(2000); connection.setReadTimeout(4000);
            connection.setRequestProperty("Authorization",authorization);
            connection.setRequestProperty("Accept","application/json");
            connection.setUseCaches(false);
            int status=connection.getResponseCode();
            if(status==401 || status==403 || status==404 || status==410) return new Read("INACCESSIBLE",null);
            if(status!=200 || connection.getContentLengthLong()>MAX_BYTES) return new Read("UNAVAILABLE",null);
            try(var stream=connection.getInputStream()) {
                var bytes=stream.readNBytes(MAX_BYTES+1);
                if(bytes.length>MAX_BYTES) return new Read("UNAVAILABLE",null);
                var body=json.readTree(bytes);
                return body!=null && body.isObject()?new Read("AVAILABLE",body):new Read("UNAVAILABLE",null);
            }
        } catch(IOException failure) {
            return new Read("UNAVAILABLE",null);
        } finally { if(connection!=null) connection.disconnect(); }
    }

    public static ObjectNode leg(UUID id,String availability) {
        return com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode().put("id",id.toString()).put("availability",availability);
    }
    private static UUID id(JsonNode input) {
        if(input==null || !input.isTextual())return null;
        try{return UUID.fromString(input.textValue());}catch(IllegalArgumentException invalid){return null;}
    }
    private static JsonNode either(JsonNode body,String first,String second) {
        return body.has(first)?body.get(first):body.get(second);
    }
    private static void put(ObjectNode leg,String key,JsonNode source) {
        leg.put(key,source!=null && source.isTextual()?source.textValue():null);
    }
    private static void instant(ObjectNode leg,String key,JsonNode source) {
        String value=null;
        if(source!=null && source.isTextual()) {
            try {value=ZonedDateTime.parse(source.textValue()).toInstant().toString();}
            catch(DateTimeParseException malformed) { /* Unknown times stay unknown. */ }
        }
        leg.put(key,value);
    }
}
