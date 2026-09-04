package com.ridersync.rides.service;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class RideLeadershipService {
    public enum Role { CO_LEADER, SWEEP, OWNER }
    public record Offer(UUID id, UUID userId, Role role) {}
    public record Event(long id, UUID userId, UUID actorId, String role, String action, Instant createdAt) {}
    public record Leadership(UUID ownerId, long revision, Map<UUID, String> roles, List<Offer> offers, List<Event> history) {}
    private record Ride(UUID owner, String status) {}
    private static final RowMapper<Offer> OFFER = (rs, n) -> new Offer(rs.getObject("id", UUID.class),
            rs.getObject("user_id", UUID.class), Role.valueOf(rs.getString("role")));
    private final JdbcTemplate db;

    public RideLeadershipService(JdbcTemplate db) { this.db = db; }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Leadership read(UUID rideId, UUID actor) {
        Ride ride = ride(rideId, actor, false);
        requireMember(rideId, actor, ride);
        return snapshot(rideId, ride.owner());
    }

    @Transactional
    public Leadership offer(UUID rideId, UUID actor, UUID target, Role role, long revision) {
        Ride ride = ride(rideId, actor, true);
        requireOwner(ride, actor);
        requireCurrent(rideId, ride, revision);
        if (target.equals(ride.owner())) throw conflict("The owner already leads this ride.");
        String current = acceptedRole(rideId, target);
        if (role.name().equals(current)) throw conflict("The rider already holds this role.");
        if (db.queryForObject("SELECT EXISTS(SELECT 1 FROM rides_schema.ride_role_offers WHERE ride_id=? AND (user_id=? OR (role=? AND role IN ('SWEEP','OWNER'))))",
                Boolean.class, rideId, target, role.name())) throw conflict("Resolve the outstanding offer first.");
        if (role == Role.SWEEP && db.queryForObject("SELECT EXISTS(SELECT 1 FROM rides_schema.ride_participants WHERE ride_id=? AND role='SWEEP' AND status='ACCEPTED')",
                Boolean.class, rideId)) throw conflict("Revoke the current sweep before offering the role.");
        db.update("INSERT INTO rides_schema.ride_role_offers(ride_id,user_id,role) VALUES (?,?,?)", rideId, target, role.name());
        log(rideId, target, actor, role.name(), "OFFERED");
        return snapshot(rideId, ride.owner());
    }

    @Transactional
    public Leadership respond(UUID rideId, UUID actor, UUID offerId, String action, long revision) {
        Ride ride = ride(rideId, actor, true);
        requireMember(rideId, actor, ride);
        requireCurrent(rideId, ride, revision);
        Offer offer = db.query("SELECT id,user_id,role FROM rides_schema.ride_role_offers WHERE ride_id=? AND id=?", OFFER, rideId, offerId)
                .stream().findFirst().orElseThrow(() -> conflict("This offer is no longer pending."));
        if ("cancel".equals(action)) requireOwner(ride, actor);
        else if (!offer.userId().equals(actor)) throw new ResponseStatusException(FORBIDDEN, "Only the invited rider can respond.");
        db.update("DELETE FROM rides_schema.ride_role_offers WHERE id=?", offerId);
        UUID owner = ride.owner();
        switch (action) {
            case "accept" -> {
                String oldRole = acceptedRole(rideId, actor);
                if ("CO_LEADER".equals(oldRole) || "SWEEP".equals(oldRole)) log(rideId, actor, actor, oldRole, "REVOKED");
                if (offer.role() == Role.OWNER) {
                    // A successor must issue their own invitations after a handover.
                    db.update("""
                        WITH expired AS (DELETE FROM rides_schema.ride_role_offers WHERE ride_id=? RETURNING user_id,role)
                        INSERT INTO rides_schema.ride_role_history(ride_id,user_id,actor_id,role,action)
                        SELECT ?,user_id,?,role,'CANCELLED' FROM expired
                        """, rideId, rideId, actor);
                    db.update("""
                        INSERT INTO rides_schema.ride_participants(ride_id,user_id,role,status) VALUES (?,?,'RIDER','ACCEPTED')
                        ON CONFLICT(ride_id,user_id) DO UPDATE SET role='RIDER',status='ACCEPTED'
                        """, rideId, owner);
                    log(rideId, owner, actor, "OWNER", "REVOKED");
                    db.update("UPDATE rides_schema.rides SET creator_id=?,updated_at=clock_timestamp() WHERE id=?", actor, rideId);
                    owner = actor;
                }
                setRole(rideId, actor, offer.role() == Role.OWNER ? "LEADER" : offer.role().name());
                log(rideId, actor, actor, offer.role().name(), "ACCEPTED");
            }
            case "decline" -> log(rideId, offer.userId(), actor, offer.role().name(), "DECLINED");
            case "cancel" -> log(rideId, offer.userId(), actor, offer.role().name(), "CANCELLED");
            default -> throw new ResponseStatusException(BAD_REQUEST, "Unknown response.");
        }
        return snapshot(rideId, owner);
    }

    @Transactional
    public Leadership revoke(UUID rideId, UUID actor, UUID target, long revision) {
        Ride ride = ride(rideId, actor, true);
        requireOwner(ride, actor);
        requireCurrent(rideId, ride, revision);
        String role = acceptedRole(rideId, target);
        if (!List.of("CO_LEADER", "SWEEP").contains(role)) throw conflict("Only an active co-leader or sweep can be revoked.");
        db.update("""
            WITH expired AS (DELETE FROM rides_schema.ride_role_offers WHERE ride_id=? AND user_id=? RETURNING role)
            INSERT INTO rides_schema.ride_role_history(ride_id,user_id,actor_id,role,action)
            SELECT ?,?,?,role,'CANCELLED' FROM expired
            """, rideId, target, rideId, target, actor);
        setRole(rideId, target, "RIDER");
        log(rideId, target, actor, role, "REVOKED");
        return snapshot(rideId, actor);
    }

    private void setRole(UUID rideId, UUID user, String role) {
        if (db.update("UPDATE rides_schema.ride_participants SET role=? WHERE ride_id=? AND user_id=? AND status='ACCEPTED'", role, rideId, user) != 1)
            throw conflict("The rider has left this ride.");
    }

    private Ride ride(UUID id, UUID actor, boolean lock) {
        if (actor == null) throw new ResponseStatusException(UNAUTHORIZED, "Sign in to see ride leadership.");
        return db.query("SELECT creator_id,status FROM rides_schema.rides WHERE id=?" + (lock ? " FOR UPDATE" : ""),
                (r,n) -> new Ride(r.getObject(1, UUID.class),r.getString(2)), id)
                .stream().findFirst().orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Ride not found."));
    }

    private String acceptedRole(UUID rideId, UUID target) {
        return db.queryForList("SELECT role FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=? AND status='ACCEPTED' FOR UPDATE", String.class, rideId, target)
                .stream().findFirst().orElseThrow(() -> conflict("Choose an accepted ride member."));
    }

    private void requireMember(UUID rideId, UUID actor, Ride ride) {
        if (!actor.equals(ride.owner()) && !db.queryForObject("SELECT EXISTS(SELECT 1 FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=? AND status='ACCEPTED')",
                Boolean.class, rideId, actor)) throw new ResponseStatusException(FORBIDDEN, "Only ride members can see leadership.");
    }

    private void requireOwner(Ride ride, UUID actor) {
        if (!actor.equals(ride.owner())) throw new ResponseStatusException(FORBIDDEN, "Only the owner can change ride leadership.");
    }

    private void requireCurrent(UUID rideId, Ride ride, long suppliedRevision) {
        if (List.of("COMPLETED","CANCELLED").contains(ride.status())) throw conflict("This ride has ended.");
        long latest = db.queryForObject("SELECT COALESCE(MAX(id),0) FROM rides_schema.ride_role_history WHERE ride_id=?", Long.class, rideId);
        if (latest != suppliedRevision) throw conflict("Ride leadership changed. Refresh and review the latest roles.");
    }

    private Leadership snapshot(UUID rideId, UUID owner) {
        List<Offer> offers = db.query("SELECT id,user_id,role FROM rides_schema.ride_role_offers WHERE ride_id=? ORDER BY id", OFFER, rideId);
        List<Event> history = db.query("SELECT * FROM rides_schema.ride_role_history WHERE ride_id=? ORDER BY id DESC",
                (r,n) -> new Event(r.getLong("id"), r.getObject("user_id",UUID.class), r.getObject("actor_id",UUID.class),
                        r.getString("role"), r.getString("action"), r.getTimestamp("created_at").toInstant()), rideId);
        Map<UUID, String> roles = new LinkedHashMap<>();
        db.query("SELECT user_id,role FROM rides_schema.ride_participants WHERE ride_id=? AND status='ACCEPTED' ORDER BY user_id",
                row -> {
                    String role = row.getString("role");
                    String canonical = "CO_LEADER".equals(role) || "SWEEP".equals(role) ? role : "RIDER";
                    roles.put(row.getObject("user_id", UUID.class), canonical);
                }, rideId);
        if (owner != null) roles.put(owner, "OWNER");
        return new Leadership(owner, history.isEmpty() ? 0 : history.get(0).id(), roles, offers, history);
    }

    private void log(UUID rideId, UUID user, UUID actor, String role, String action) {
        db.update("INSERT INTO rides_schema.ride_role_history(ride_id,user_id,actor_id,role,action) VALUES (?,?,?,?,?)", rideId, user, actor, role, action);
    }

    private static ResponseStatusException conflict(String reason) { return new ResponseStatusException(CONFLICT, reason); }
}
