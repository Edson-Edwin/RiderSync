package com.ridersync.auth.service;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Erasure only. The Rides contract supplies and locks the exact targets.
 * No live position is read or written by the account coordinator. */
@Component
@ConditionalOnProperty(name = "realtime.authority.enabled", havingValue = "true")
final class LiveAccountErasure {
    private final JdbcTemplate db;
    private final StringRedisTemplate redis;

    LiveAccountErasure(JdbcTemplate db, StringRedisTemplate redis) {
        this.db = db;
        this.redis = redis;
    }

    boolean ready() {
        return Boolean.TRUE.equals(db.queryForObject("""
                SELECT has_function_privilege(to_regprocedure('rides_schema.lock_live_erasure_v1(uuid)'), 'EXECUTE')
                """, Boolean.class));
    }

    record Room(UUID id, boolean owned, UUID[] members) {}

    List<Room> lock(UUID account) {
        return db.query("SELECT * FROM rides_schema.lock_live_erasure_v1(?)", (row, index) ->
                new Room(row.getObject("room", UUID.class), row.getBoolean("whole_room"),
                        (UUID[]) row.getArray("members").getArray()), account);
    }

    // A single script serializes each room's deletion with realtime writes.
    // Keep only temporary revocation fences for writes authorized before SQL commit.
    private static final DefaultRedisScript<Long> ERASE = new DefaultRedisScript<>("""
            if ARGV[1]=='room' then
              redis.call('DEL',KEYS[2],KEYS[3],KEYS[4],KEYS[5],KEYS[6],KEYS[7])
            else
              redis.call('HDEL',KEYS[2],ARGV[5])
              redis.call('HDEL',KEYS[3],ARGV[5])
              redis.call('HDEL',KEYS[4],ARGV[5])
              redis.call('ZREM',KEYS[5],ARGV[5])
              redis.call('ZREM',KEYS[6],ARGV[5])
            end
            for i=5,#ARGV do
              local user=ARGV[i]
              local previous=redis.call('HGET',KEYS[1],user)
              if not previous or tonumber(previous)<tonumber(ARGV[2]) then
                redis.call('HSET',KEYS[1],user,ARGV[2])
              end
              local event=cjson.encode({ride_id=ARGV[4],user_id=user,timestamp=ARGV[3],
                                         speed_kmh=-1,latitude=0,longitude=0,revoked=true})
              redis.call('PUBLISH','ride:tracking:'..ARGV[4],event)
            end
            redis.call('EXPIRE',KEYS[1],86400)
            return #ARGV-4
            """, Long.class);

    void erase(List<Room> rooms) {
        for (Room room : rooms) {
            String key = "ride:tracking:{" + room.id() + "}:";
            var keys = List.of(key+"fences", key+"latest", key+"seen", key+"sessions",
                    key+"timestamps", key+"changes", key+"cursor");
            Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
            var args = new ArrayList<String>(4 + room.members().length);
            args.add(room.owned() ? "room" : "member");
            args.add(Long.toString(ChronoUnit.MICROS.between(Instant.EPOCH,now)));
            args.add(now.toString());
            args.add(room.id().toString());
            for (UUID member : room.members()) args.add(member.toString());
            try {
                Long count = redis.execute(ERASE, keys, args.toArray());
                if (count == null || count != room.members().length) throw PlatformAccountDeletion.unavailable();
            } catch (DataAccessException failure) {
                throw PlatformAccountDeletion.unavailable();
            }
        }
    }
}
