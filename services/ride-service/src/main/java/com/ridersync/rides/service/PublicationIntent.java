package com.ridersync.rides.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.ridersync.rides.dto.RideDto;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;

/** A creator-scoped key whose receipt commits with the ride and outbox entry. */
record PublicationIntent(String scope, String payload, Long draftRevision) {
    private static final ObjectMapper JSON = new ObjectMapper()
            .registerModule(new JavaTimeModule())
            .setSerializationInclusion(JsonInclude.Include.NON_NULL);

    static PublicationIntent of(UUID creator, UUID key, RideDto.CreateRideRequest request, Long draftRevision) {
        if (key == null) return null;
        if (creator == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required.");
        try {
            return new PublicationIntent(creator + "/" + key, JSON.writeValueAsString(new Object[]{draftRevision, request}), draftRevision);
        } catch (JsonProcessingException failure) {
            throw new IllegalStateException("Cannot encode ride publication intent", failure);
        }
    }

    void lock(JdbcTemplate db) {
        // Concurrent attempts may route in parallel. Serialize only the final database writes.
        db.query("select pg_advisory_xact_lock(hashtextextended(?, 0))", rs -> {}, scope);
    }

    UUID publishedRide(JdbcTemplate db) {
        if (draftRevision != null) {
            // Older releases retained the revision and ride ID only. Bind the first matching
            // replay atomically so concurrent retries with different bodies cannot both win.
            db.update("""
                    update rides_schema.ride_publication_receipts
                       set payload_hash = sha256(convert_to(cast(? as jsonb)::text, 'UTF8'))
                     where intent_hash = sha256(convert_to(?, 'UTF8'))
                       and payload_hash = sha256(convert_to(?, 'UTF8'))
                    """, payload, scope, "legacy-draft:" + draftRevision);
        }
        // JSONB normalizes object key order. The receipt contains only fingerprints and the live ride ID.
        var matches = db.query("""
                select ride_id, payload_hash = sha256(convert_to(cast(? as jsonb)::text, 'UTF8')) as same_payload
                  from rides_schema.ride_publication_receipts
                 where intent_hash = sha256(convert_to(?, 'UTF8'))
                """, (rs, row) -> {
            if (!rs.getBoolean("same_payload")) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "This publication key was used for a different request.");
            }
            UUID ride = rs.getObject("ride_id", UUID.class);
            if (ride == null) throw new ResponseStatusException(HttpStatus.GONE, "This published ride was deleted.");
            return ride;
        }, payload, scope);
        return matches.isEmpty() ? null : matches.get(0);
    }

    void record(JdbcTemplate db, UUID ride) {
        db.update("""
                insert into rides_schema.ride_publication_receipts(intent_hash, payload_hash, ride_id)
                values (sha256(convert_to(?, 'UTF8')), sha256(convert_to(cast(? as jsonb)::text, 'UTF8')), ?)
                """, scope, payload, ride);
    }
}
