package com.ridersync.rental.dto;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Creation time and ID are immutable; old nullable creation dates sort after dated rows. */
public record BookingCursor(ZonedDateTime createdAt,UUID id) {
    public static String encode(ZonedDateTime createdAt,UUID id) {
        return (createdAt==null?"-":createdAt.toInstant().toString())+","+id;
    }
    public static BookingCursor parse(String value) {
        if(value==null) return new BookingCursor(null,null);
        var parts=value.split(",",-1);
        try {
            if(parts.length!=2) throw new IllegalArgumentException();
            var time=parts[0].equals("-")?null:Instant.parse(parts[0]).atZone(ZoneOffset.UTC);
            return new BookingCursor(time,UUID.fromString(parts[1]));
        } catch(java.time.DateTimeException | IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Invalid booking cursor.");
        }
    }
}
