package com.ridersync.rides.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rides.domain.RideLocationSnapshot;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Realtime owns positions. Rides projects only the observation time for roll call. */
@Component
@ConditionalOnProperty(name = "realtime.authority.enabled", havingValue = "true")
public final class RealtimeLocationAuthority {
    private static final Logger log = LoggerFactory.getLogger(RealtimeLocationAuthority.class);
    private static final Duration RETENTION = Duration.ofHours(24);
    private final StringRedisTemplate redis;
    private final JdbcTemplate db;
    private final ObjectMapper mapper;
    private final Clock clock;

    public RealtimeLocationAuthority(StringRedisTemplate redis, JdbcTemplate db, ObjectMapper mapper, Clock clock) {
        this.redis = redis;
        this.db = db;
        this.mapper = mapper;
        this.clock = clock;
    }

    private String prefix(UUID ride) { return "ride:tracking:{" + ride + "}:"; }

    // Fresh realtime checks must wait for a concurrent removal to commit.
    // Lock per rider, without updating any tuples. READ COMMITTED takes a new
    // snapshot for the membership SELECT after this statement returns.
    private String membershipKey(UUID ride, UUID user) {
        return "live-membership:" + ride + ":" + user;
    }

    void awaitMembership(UUID ride, UUID user) {
        db.queryForObject("SELECT true FROM pg_advisory_xact_lock_shared(hashtextextended(?, 0))",
                Boolean.class, membershipKey(ride, user));
    }

    // A revoked user must lose their position even after rejoining. Serialize
    // the fence with the Go writer. If SQL later rolls back, stay stopped.
    private static final DefaultRedisScript<String> REVOKE = new DefaultRedisScript<>("""
            local seen=redis.call('HGET',KEYS[1],ARGV[1])
            local previous=redis.call('HGET',KEYS[2],ARGV[1])
            if not previous or tonumber(previous)<tonumber(ARGV[2]) then
              redis.call('HSET',KEYS[2],ARGV[1],ARGV[2])
            end
            redis.call('EXPIRE',KEYS[2],86400)
            redis.call('HDEL',KEYS[1],ARGV[1])
            redis.call('HDEL',KEYS[3],ARGV[1])
            redis.call('ZREM',KEYS[4],ARGV[1])
            redis.call('ZREM',KEYS[5],ARGV[1])
            redis.call('HDEL',KEYS[6],ARGV[1])
            redis.call('PUBLISH',ARGV[3],ARGV[4])
            return seen or ''
            """, String.class);

    void revoke(UUID ride, UUID user) {
        db.queryForObject("SELECT true FROM pg_advisory_xact_lock(hashtextextended(?, 0))",
                Boolean.class, membershipKey(ride, user));
        String key = prefix(ride);
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        String stop = """
                {"ride_id":"%s","user_id":"%s","timestamp":"%s","speed_kmh":-1,"latitude":0,"longitude":0,"revoked":true}
                """.formatted(ride, user, now).strip();
        String last;
        try {
            last = redis.execute(REVOKE, List.of(key + "seen", key + "fences", key + "latest",
                    key + "timestamps", key + "changes", key + "sessions"), user.toString(),
                    Long.toString(ChronoUnit.MICROS.between(Instant.EPOCH, now)), "ride:tracking:" + ride, stop);
        } catch (DataAccessException failure) {
            throw unavailable();
        }
        if (last == null) throw unavailable();
        Instant seen = parseTime(last);
        if (seen != null) db.update("""
                UPDATE rides_schema.roll_call_members SET last_observed_at=GREATEST(last_observed_at,?)
                WHERE ride_id=? AND user_id=? AND membership_active
                """, Timestamp.from(seen), ride, user);
    }

    void removeRoom(UUID ride, UUID creator, List<UUID> participants) {
        var members = new java.util.TreeSet<>(participants);
        if (creator != null) members.add(creator);
        for (UUID member : members) revoke(ride, member);

        // Clear even orphaned entries. Keep the fences until pre-deletion
        // grants and outstanding publications have expired.
        String key = prefix(ride);
        try {
            redis.delete(List.of(key + "latest", key + "timestamps", key + "seen",
                    key + "changes", key + "sessions", key + "cursor"));
        } catch (DataAccessException failure) {
            throw unavailable();
        }
    }

    /** Legacy clients may still enqueue a redundant POST. Never write those coordinates or fall back to SQL. */
    List<RideLocationSnapshot> current(UUID ride, List<UUID> members) {
        if (members.isEmpty()) return List.of();
        List<String> fields = members.stream().map(UUID::toString).toList();
        List<String> values;
        try {
            values = redis.<String,String>opsForHash().multiGet(prefix(ride) + "latest", fields);
        } catch (DataAccessException failure) {
            throw unavailable();
        }
        if (values == null || values.size() != fields.size()) throw unavailable();
        var results = new ArrayList<RideLocationSnapshot>();
        for (int i = 0; i < members.size(); i++) {
            if (values.get(i) == null) continue;
            try {
                JsonNode point = mapper.readTree(values.get(i));
                if (!ride.toString().equals(point.path("ride_id").asText())
                        || !fields.get(i).equals(point.path("user_id").asText())) continue;
                Instant time = parseTime(point.path("timestamp").asText());
                double speed = number(point, "speed_kmh"), heading = number(point, "heading");
                double lat = number(point, "latitude"), lon = number(point, "longitude");
                if (time == null || !Double.isFinite(speed) || speed < 0 || !Double.isFinite(heading)
                        || !Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180) continue;
                var observed = time.atZone(ZoneOffset.UTC);
                UUID id = UUID.nameUUIDFromBytes((ride + ":" + fields.get(i)).getBytes(StandardCharsets.UTF_8));
                results.add(new RideLocationSnapshot(id, ride, members.get(i), lat, lon, speed, heading, observed, observed));
            } catch (JsonProcessingException malformed) {
                throw unavailable();
            }
        }
        return results;
    }

    private static double number(JsonNode node, String name) {
        JsonNode field = node.path(name);
        return field.isNumber() ? field.doubleValue() : Double.NaN;
    }

    private Instant parseTime(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            Instant instant = Instant.parse(value);
            Instant now = clock.instant();
            return instant.isBefore(now.minus(RETENTION)) || instant.isAfter(now.plusSeconds(5)) ? null : instant;
        } catch (DateTimeParseException invalid) {
            return null;
        }
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Live locations unavailable");
    }

    // The metadata hash has no coordinates. Unavailable telemetry must not
    // prevent explicit check-ins or erase the last successfully recorded time.
    Map<String, Instant> observations(UUID ride, UUID self) {
        Map<String, Instant> times = new HashMap<>();
        try {
            String key = prefix(ride) + "seen";
            var hash = redis.<String,String>opsForHash();
            if (self != null) {
                Instant time = parseTime(hash.get(key, self.toString()));
                return time == null ? Map.of() : Map.of(self.toString(), time);
            }
            hash.entries(key).forEach((user,value) -> {
                Instant time = parseTime(value);
                if (time != null) times.put(user,time);
            });
        } catch (DataAccessException failure) {
            log.warn("Realtime observation times unavailable. Using last persisted roll-call times");
        }
        return times;
    }

    // Coalesce moving fixes instead of writing one database row per GPS event.
    @Scheduled(fixedDelayString = "${realtime.authority.sync-delay-ms:30000}")
    void checkpoint() {
        var active = db.queryForList("""
                SELECT c.ride_id FROM rides_schema.roll_calls c
                JOIN rides_schema.rides r ON r.id=c.ride_id WHERE r.status='ACTIVE'
                """, UUID.class);
        active.forEach(this::checkpoint);
    }

    void checkpoint(UUID ride) {
        var times = observations(ride, null);
        if (times.isEmpty()) return;
        var payload = mapper.createObjectNode();
        times.forEach((user, time) -> payload.put(user, time.toString()));
        db.update("""
                UPDATE rides_schema.roll_call_members m SET last_observed_at=t.value::timestamptz
                FROM jsonb_each_text(?::jsonb) t
                WHERE m.ride_id=? AND m.membership_active AND m.user_id::text=t.key
                  AND (m.last_observed_at IS NULL OR m.last_observed_at<t.value::timestamptz)
                """, payload.toString(), ride);
    }
}
