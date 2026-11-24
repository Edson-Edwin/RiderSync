package com.ridersync.rides.service;

import java.time.Instant;
import java.util.HashSet;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RideVoiceService {
    private static final Logger log = LoggerFactory.getLogger(RideVoiceService.class);
    static final String ROOM_PREFIX = "ridersync-ride-voice-v1-";
    private static final String ACTIVE_ROSTER = """
            SELECT accepted.user_id FROM rides_schema.rides AS ride
            CROSS JOIN LATERAL (
                SELECT ride.creator_id AS user_id
                UNION
                SELECT member.user_id FROM rides_schema.ride_participants AS member
                WHERE member.ride_id = ride.id AND member.status = 'ACCEPTED'
            ) AS accepted
            WHERE ride.id = ? AND ride.status = 'ACTIVE'
                AND to_regclass('auth_schema.users') IS NOT NULL
                AND rides_schema.bike_choice_account_active(accepted.user_id)
            """;

    public record Availability(boolean available) {}
    public record Grant(String url, String token, Instant expiresAt) {
        @Override public String toString() { return "RideVoiceGrant[expiresAt=" + expiresAt + "]"; }
    }

    private final JdbcTemplate db;
    private final LiveKitRideVoice provider;
    private final AtomicBoolean checking = new AtomicBoolean();

    public RideVoiceService(JdbcTemplate db, LiveKitRideVoice provider) {
        this.db = db;
        this.provider = provider;
    }

    public Availability availability(UUID ride, UUID actor) {
        return new Availability(provider.enabled() && allowed(ride, actor));
    }

    public Grant join(UUID ride, UUID actor) {
        if (!provider.enabled()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Ride voice is unavailable.");
        }
        if (!allowed(ride, actor)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride voice is available to confirmed riders during an active ride.");
        }
        var now = Instant.now();
        var expires = now.plusSeconds(90);
        return new Grant(provider.url(), provider.joinToken(ROOM_PREFIX + ride, actor.toString(), now, expires), expires);
    }

    private boolean allowed(UUID ride, UUID actor) {
        return actor != null && Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS (" + ACTIVE_ROSTER + " AND accepted.user_id = ?)", Boolean.class, ride, actor));
    }

    @Scheduled(fixedDelay = 30_000)
    public void checkMembership() {
        if (!provider.enabled() || !checking.compareAndSet(false, true)) return;
        // Cloud requests have their own deadlines and do not delay other scheduled jobs.
        Thread.startVirtualThread(() -> {
            try {
                reconcileRooms();
            } catch (RuntimeException unavailable) {
                log.warn("Ride voice membership reconciliation could not reach its dependencies.");
            } finally {
                checking.set(false);
            }
        });
    }

    void reconcileRooms() {
        for (var room : provider.rooms()) {
            UUID id = rideId(room.name());
            if (id == null) continue;
            try {
                var eligible = new HashSet<>(db.queryForList(ACTIVE_ROSTER, UUID.class, id));
                for (var participant : provider.participants(room.name())) {
                    String identity = participant.identity();
                    if (identity == null || eligible.contains(parseUuid(identity))) continue;
                    try {
                        provider.remove(room.name(), identity);
                    } catch (RuntimeException unavailable) {
                        log.warn("Revocation of one ride voice participant will be retried if still present.");
                    }
                }
                if (eligible.isEmpty()) provider.delete(room.name());
            } catch (RuntimeException unavailable) {
                log.warn("Ride voice membership reconciliation for one room will be retried.");
            }
        }
    }

    private static UUID rideId(String room) {
        return room != null && room.startsWith(ROOM_PREFIX) ? parseUuid(room.substring(ROOM_PREFIX.length())) : null;
    }

    private static UUID parseUuid(String value) {
        if (value == null || value.length() != 36) return null;
        try {
            UUID id = UUID.fromString(value);
            return id.toString().equals(value) ? id : null;
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }
}
