package com.ridersync.rides.service;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class RideRollCallService {
    public enum Action { ENABLE, RSVP_GOING, RSVP_LATE, RSVP_NOT_GOING, CONFIRM, LEAVE_EARLY, OPEN_CHECKPOINT, OPEN_FINISH }
    public record Member(UUID userId, String rsvp, boolean departureConfirmed, boolean checkpointConfirmed,
                         boolean finished, boolean leftEarly, boolean membershipActive, Instant lastSeenAt) {}
    public record Event(long id, UUID actorId, UUID userId, String action, String note, String phase,
                        String checkpointName, int checkpointNumber, Instant createdAt) {}
    public record Snapshot(boolean enabled, long revision, String rideStatus, String phase, String checkpointName,
                           boolean canManage, List<Member> members, List<Event> history) {}
    private record Access(String status, UUID owner, boolean manager) {}
    private record Stage(String phase, String checkpoint, int number) {}
    private final JdbcTemplate db;

    private final java.util.Optional<RealtimeLocationAuthority> realtime;

    public RideRollCallService(JdbcTemplate db, java.util.Optional<RealtimeLocationAuthority> realtime) {
        this.db = db;
        this.realtime = realtime;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Snapshot read(UUID ride, UUID actor) {
        return snapshot(ride, actor, access(ride,actor,false));
    }

    @Transactional
    public Snapshot act(UUID ride, UUID actor, Action action, long revision, UUID target, String note, String checkpoint) {
        Access access = access(ride,actor,true);
        if (!List.of("PLANNED","PUBLISHED","ACTIVE").contains(access.status())) throw conflict("This ride has ended.");
        note = clean(note);
        checkpoint = clean(checkpoint);
        boolean managing = switch (action) { case ENABLE, OPEN_CHECKPOINT, OPEN_FINISH -> true; default -> false; };
        if (managing && !access.manager()) throw new ResponseStatusException(FORBIDDEN,"An owner, co-leader or sweep must manage this stop.");
        if (managing && target != null) throw invalid("This action applies to the whole group.");
        UUID rider = target == null ? actor : target;
        if (!rider.equals(actor)) {
            if (!access.manager() || (action != Action.CONFIRM && action != Action.LEAVE_EARLY))
                throw new ResponseStatusException(FORBIDDEN,"You can only respond for yourself.");
            if (note == null) throw invalid("Add a note describing how you verified the rider in person or by direct contact.");
        }
        if (action == Action.OPEN_CHECKPOINT && checkpoint == null) throw invalid("Give this checkpoint a name.");
        if (action != Action.OPEN_CHECKPOINT && checkpoint != null) throw invalid("A checkpoint name applies only when opening a checkpoint.");
        checkRevision(ride,revision,rider,managing);
        Stage stage = stage(ride);
        if (action == Action.ENABLE) {
            if (stage != null) throw conflict("Roll call is already enabled.");
            boolean active = "ACTIVE".equals(access.status());
            db.update("INSERT INTO rides_schema.roll_calls(ride_id,phase,checkpoint_name,checkpoint_number) VALUES (?,?,?,?)",
                    ride, active ? "CHECKPOINT" : "DEPARTURE", active ? "Current regroup" : null, active ? 1 : 0);
            db.update("""
                    INSERT INTO rides_schema.roll_call_members(ride_id,user_id)
                    SELECT ?,user_id FROM rides_schema.ride_participants WHERE ride_id=? AND status='ACCEPTED'
                    UNION SELECT id,creator_id FROM rides_schema.rides WHERE id=? AND creator_id IS NOT NULL
                    """,ride,ride,ride);
        } else {
            if (stage == null) throw conflict("Enable roll call before recording a response.");
            if (managing) advance(ride, access, stage, action, checkpoint);
            else riderAction(ride, rider, action, stage, access.status());
        }
        db.update("""
                INSERT INTO rides_schema.roll_call_history(ride_id,actor_id,user_id,action,note,phase,checkpoint_name,checkpoint_number)
                SELECT ride_id,?,?,?,?,phase,checkpoint_name,checkpoint_number FROM rides_schema.roll_calls WHERE ride_id=?
                """,actor,managing ? null : rider,action.name(),note,ride);
        return snapshot(ride,actor,access);
    }

    private void advance(UUID ride, Access access, Stage stage, Action action, String checkpoint) {
        if (!"ACTIVE".equals(access.status())) throw conflict("Start the ride before opening a stop.");
        if ("FINISH".equals(stage.phase())) throw conflict("The final check-out is already open.");
        long missing = db.queryForObject("SELECT rides_schema.roll_call_unaccounted(?)",Long.class,ride);
        if (missing > 0) throw conflict(missing + " rider(s) are unaccounted for at this stop. Contact them before advancing.");
        boolean finish = action == Action.OPEN_FINISH;
        db.update("UPDATE rides_schema.roll_calls SET phase=?,checkpoint_name=?,checkpoint_number=checkpoint_number+1 WHERE ride_id=?",
                finish ? "FINISH" : "CHECKPOINT", finish ? null : checkpoint,ride);
    }

    private void riderAction(UUID ride, UUID user, Action action, Stage stage, String rideStatus) {
        var member = db.query("""
                SELECT rsvp,departure_confirmed,last_checkpoint,finished,left_early
                FROM rides_schema.roll_call_members WHERE ride_id=? AND user_id=?
                """,(r,n) -> new Attendance(r.getString(1),r.getBoolean(2),r.getInt(3),r.getBoolean(4),r.getBoolean(5)),ride,user)
                .stream().findFirst().orElseThrow(() -> conflict("That rider is no longer on this roll call."));
        if (member.finished() || member.left()) throw conflict("The rider already checked out or recorded an early departure.");
        switch (action) {
            case RSVP_GOING, RSVP_LATE, RSVP_NOT_GOING -> {
                String rsvp = action.name().substring("RSVP_".length());
                if (rsvp.equals(member.rsvp())) throw conflict("This RSVP is already recorded.");
                if (!"GOING".equals(rsvp) && (member.departed() || member.checkpoint() >= 0))
                    throw conflict("The rider already checked in. Record an early departure if they leave.");
                db.update("UPDATE rides_schema.roll_call_members SET rsvp=? WHERE ride_id=? AND user_id=?",rsvp,ride,user);
            }
            case LEAVE_EARLY -> {
                if (!"ACTIVE".equals(rideStatus)) throw conflict("Before departure, use a not-going RSVP.");
                if ("NOT_GOING".equals(member.rsvp())) throw conflict("The rider already opted out.");
                db.update("UPDATE rides_schema.roll_call_members SET left_early=true WHERE ride_id=? AND user_id=?",ride,user);
            }
            case CONFIRM -> {
                if ("NOT_GOING".equals(member.rsvp())) throw conflict("Change the RSVP to going before checking in.");
                switch (stage.phase()) {
                    case "DEPARTURE" -> {
                        if (member.departed()) throw conflict("Departure attendance is already confirmed.");
                        db.update("UPDATE rides_schema.roll_call_members SET departure_confirmed=true WHERE ride_id=? AND user_id=?",ride,user);
                    }
                    case "CHECKPOINT" -> {
                        if (member.checkpoint()==stage.number()) throw conflict("The rider is already confirmed at this checkpoint.");
                        db.update("UPDATE rides_schema.roll_call_members SET last_checkpoint=? WHERE ride_id=? AND user_id=?",stage.number(),ride,user);
                    }
                    case "FINISH" -> db.update("UPDATE rides_schema.roll_call_members SET finished=true WHERE ride_id=? AND user_id=?",ride,user);
                    default -> throw new IllegalStateException("Unknown roll call phase");
                }
            }
            default -> throw invalid("Choose a rider action.");
        }
    }
    private record Attendance(String rsvp, boolean departed, int checkpoint, boolean finished, boolean left) {}

    private Access access(UUID ride, UUID actor, boolean lock) {
        if (actor == null) throw new ResponseStatusException(UNAUTHORIZED,"Sign in to see roll call.");
        var header = db.query("SELECT creator_id,status FROM rides_schema.rides WHERE id=?" + (lock ? " FOR UPDATE" : ""),
                (r,n) -> new Access(r.getString("status"),r.getObject("creator_id",UUID.class),false),ride)
                .stream().findFirst().orElseThrow(() -> new ResponseStatusException(NOT_FOUND,"Ride not found."));
        if (actor.equals(header.owner())) return new Access(header.status(),header.owner(),true);
        String role = db.queryForList("SELECT role FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=? AND status='ACCEPTED'",
                String.class,ride,actor).stream().findFirst().orElseThrow(() -> new ResponseStatusException(FORBIDDEN,"Accepted ride membership is required."));
        return new Access(header.status(),header.owner(),"CO_LEADER".equals(role) || "SWEEP".equals(role));
    }

    private void checkRevision(UUID ride, long seen, UUID rider, boolean managing) {
        if (seen == revision(ride)) return;
        // Several people can check in together. An unrelated rider's response
        // cannot change this target's attendance or the meaning of the stop.
        if (!managing && db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rides_schema.roll_call_history WHERE ride_id=? AND id=?)
                   AND NOT EXISTS(SELECT 1 FROM rides_schema.roll_call_history WHERE ride_id=? AND id>?
                                  AND (user_id IS NULL OR user_id=?))
                """,Boolean.class,ride,seen,ride,seen,rider)) return;
        throw conflict("Roll call changed. Refresh and review the current stop before responding.");
    }

    private long revision(UUID ride) {
        return db.queryForObject("SELECT COALESCE(MAX(id),0) FROM rides_schema.roll_call_history WHERE ride_id=?",Long.class,ride);
    }

    private Stage stage(UUID ride) {
        return db.query("SELECT phase,checkpoint_name,checkpoint_number FROM rides_schema.roll_calls WHERE ride_id=?",
                (r,n)->new Stage(r.getString(1),r.getString(2),r.getInt(3)),ride).stream().findFirst().orElse(null);
    }

    private Snapshot snapshot(UUID ride, UUID actor, Access access) {
        Stage stage = stage(ride);
        if (stage == null) return new Snapshot(false,0,access.status(),"DEPARTURE",null,access.manager(),List.of(),List.of());
        String memberSql = """
                SELECT m.user_id,m.rsvp,m.departure_confirmed,(?='CHECKPOINT' AND m.last_checkpoint=?) AS checkpoint_confirmed,
                       m.finished,m.left_early,m.membership_active,GREATEST(gps.observed_at,m.last_observed_at) AS last_seen_at
                FROM rides_schema.roll_call_members m LEFT JOIN rides_schema.ride_location_snapshots gps USING (ride_id,user_id)
                WHERE m.ride_id=?
                """;
        var seen = realtime.map(authority -> authority.observations(ride, access.manager() ? null : actor)).orElseGet(java.util.Map::of);
        RowMapper<Member> memberMapper = (r,n) -> {
            Timestamp observed = r.getTimestamp("last_seen_at");
            UUID user = r.getObject("user_id", UUID.class);
            Instant stored = observed == null ? null : observed.toInstant();
            Instant latest = r.getBoolean("membership_active") ? seen.get(user.toString()) : null;
            if (latest != null && (stored == null || latest.isAfter(stored))) stored = latest;
            return new Member(user,r.getString("rsvp"),r.getBoolean("departure_confirmed"),
                    r.getBoolean("checkpoint_confirmed"),r.getBoolean("finished"),r.getBoolean("left_early"),r.getBoolean("membership_active"),
                    stored);
        };
        var members = access.manager() ? db.query(memberSql + " ORDER BY m.user_id",memberMapper,stage.phase(),stage.number(),ride)
                : db.query(memberSql + " AND m.user_id=?",memberMapper,stage.phase(),stage.number(),ride,actor);
        String historySql = "SELECT * FROM rides_schema.roll_call_history WHERE ride_id=?";
        RowMapper<Event> eventMapper = (r,n) -> new Event(r.getLong("id"),r.getObject("actor_id",UUID.class),r.getObject("user_id",UUID.class),
                r.getString("action"),r.getString("note"),r.getString("phase"),r.getString("checkpoint_name"),r.getInt("checkpoint_number"),r.getTimestamp("created_at").toInstant());
        var history = access.manager() ? db.query(historySql + " ORDER BY id DESC",eventMapper,ride)
                : db.query(historySql + " AND user_id=? ORDER BY id DESC",eventMapper,ride,actor);
        return new Snapshot(true,revision(ride),access.status(),stage.phase(),stage.checkpoint(),access.manager(),members,history);
    }

    private static String clean(String value) { return value == null || value.isBlank() ? null : value.strip(); }
    private static ResponseStatusException conflict(String message) { return new ResponseStatusException(CONFLICT,message); }
    private static ResponseStatusException invalid(String message) { return new ResponseStatusException(BAD_REQUEST,message); }
}
