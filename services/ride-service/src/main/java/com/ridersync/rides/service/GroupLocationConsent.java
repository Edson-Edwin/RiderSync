package com.ridersync.rides.service;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class GroupLocationConsent {
    private final JdbcTemplate db;

    public GroupLocationConsent(JdbcTemplate db) {
        this.db = db;
    }

    public record Grant(UUID grantId, OffsetDateTime expiresAt) {}
    public record Sender(UUID userId, UUID grantId, OffsetDateTime grantedAt, OffsetDateTime expiresAt) {}

    @Transactional
    public Grant start(UUID ride, UUID user, UUID id, Integer minutes) {
        if (id == null || minutes == null || minutes != 60)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Confirm the one-hour sharing window.");
        lock(ride,user);
        member(ride,user);
        var existing = db.query("""
                SELECT grant_id,expires_at,NOT ended AND expires_at>clock_timestamp()
                FROM rides_schema.ride_location_grants WHERE ride_id=? AND user_id=? AND grant_id=?
                """, (row,n) -> {
            if (!row.getBoolean(3)) throw denied();
            return new Grant(row.getObject(1,UUID.class),row.getObject(2,OffsetDateTime.class));
        }, ride,user,id);
        if (!existing.isEmpty()) return existing.getFirst();
        db.update("UPDATE rides_schema.ride_location_grants SET ended=true WHERE ride_id=? AND user_id=? AND NOT ended",ride,user);
        return db.queryForObject("""
                INSERT INTO rides_schema.ride_location_grants(ride_id,user_id,grant_id,granted_at,expires_at)
                VALUES (?,?,?,clock_timestamp(),clock_timestamp()+interval '1 hour')
                RETURNING grant_id,expires_at
                """, (row,n) -> new Grant(row.getObject(1,UUID.class),row.getObject(2,OffsetDateTime.class)),ride,user,id);
    }

    @Transactional
    public void stop(UUID ride, UUID user, UUID id) {
        lock(ride,user);
        db.update("""
                INSERT INTO rides_schema.ride_location_grants(ride_id,user_id,grant_id,granted_at,expires_at,ended)
                SELECT id,?,?,clock_timestamp(),clock_timestamp(),true FROM rides_schema.rides WHERE id=?
                AND (rides_schema.group_location_member(id,?) OR EXISTS(SELECT FROM rides_schema.ride_location_grants g
                    WHERE g.ride_id=id AND g.user_id=? AND g.grant_id=?))
                ON CONFLICT (ride_id,user_id,grant_id) DO UPDATE SET ended=true
                """,user,id,ride,user,user,id);
    }

    public void check(UUID ride, UUID user, UUID id) {
        if (id == null || !Boolean.TRUE.equals(db.queryForObject("""
                SELECT rides_schema.group_location_member(?,?) AND EXISTS(
                    SELECT FROM rides_schema.ride_location_grants WHERE ride_id=? AND user_id=? AND grant_id=?
                    AND NOT ended AND expires_at>clock_timestamp())
                """,Boolean.class,ride,user,ride,user,id))) throw denied();
    }

    public List<Sender> senders(UUID ride, UUID viewer) {
        member(ride,viewer);
        return db.query("""
                SELECT user_id,grant_id,granted_at,expires_at FROM rides_schema.ride_location_grants
                WHERE ride_id=? AND NOT ended AND expires_at>clock_timestamp()
                AND rides_schema.group_location_member(ride_id,user_id)
                AND rides_schema.group_location_member(ride_id,?)
                """, (row,n)->new Sender(row.getObject(1,UUID.class),row.getObject(2,UUID.class),
                row.getObject(3,OffsetDateTime.class),row.getObject(4,OffsetDateTime.class)),ride,viewer);
    }

    private void lock(UUID ride, UUID user) {
        if (user == null) throw denied();
        db.queryForList("SELECT id FROM rides_schema.rides WHERE id=? FOR UPDATE",UUID.class,ride);
    }

    private void member(UUID ride, UUID user) {
        if (user == null || !Boolean.TRUE.equals(db.queryForObject("SELECT rides_schema.group_location_member(?,?)",Boolean.class,ride,user))) throw denied();
    }

    private static ResponseStatusException denied() {
        return new ResponseStatusException(HttpStatus.FORBIDDEN,"A current sharing grant and active ride membership are required.");
    }
}
