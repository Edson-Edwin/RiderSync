package com.ridersync.rental.dto;

import com.fasterxml.jackson.core.JsonGenerator;
import com.fasterxml.jackson.databind.SerializerProvider;
import com.fasterxml.jackson.databind.ser.std.StdScalarSerializer;
import java.io.IOException;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;

/** Keep the agreed offset even if the global JSON mapper uses UTC. */
public class BookingTimeSerializer extends StdScalarSerializer<ZonedDateTime> {
    public BookingTimeSerializer() { super(ZonedDateTime.class); }

    @Override
    public void serialize(ZonedDateTime value, JsonGenerator json, SerializerProvider provider) throws IOException {
        json.writeString(DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(value));
    }
}
