package com.ridersync.rides.service;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashSet;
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
public class RideRejoinService {
    public enum Action { REQUEST, PROPOSE, ACCEPT, DECLINE, CANCEL, ARRIVE }
    public record Candidate(UUID id, String name, double latitude, double longitude) {}
    public record Plan(UUID id, UUID userId, long revision, String status, UUID waypointId, String stopName,
                       Double latitude, Double longitude, String note, String responseNote, Instant proposedAt, Instant updatedAt) {}
    public record Snapshot(boolean canManage, long revision, String rideStatus, List<Plan> plans, List<Candidate> candidates) {}
    private record Ride(UUID owner, String status) {}
    private record Access(Ride ride, boolean manager) {}

    private static final String CANDIDATES = """
            SELECT id,coalesce(nullif(btrim(location_name),''),'Stop '||(sequence_order+1)) AS name,latitude,longitude
            FROM rides_schema.waypoints WHERE ride_id=? AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180
            """;
    private static final RowMapper<Candidate> CANDIDATE = (r,n) -> new Candidate(r.getObject("id",UUID.class),
            r.getString("name"),r.getDouble("latitude"),r.getDouble("longitude"));
    private static final RowMapper<Plan> PLAN = (r,n) -> {
        var proposed = r.getTimestamp("proposed_at");
        return new Plan(r.getObject("plan_id",UUID.class),r.getObject("user_id",UUID.class),r.getLong("revision"),r.getString("status"),
                r.getObject("waypoint_id",UUID.class),r.getString("stop_name"),r.getObject("latitude",Double.class),
                r.getObject("longitude",Double.class),r.getString("note"),r.getString("response_note"),
                proposed == null ? null : proposed.toInstant(),r.getTimestamp("updated_at").toInstant());
    };
    private final JdbcTemplate db;

    public RideRejoinService(JdbcTemplate db) { this.db = db; }

    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Snapshot read(UUID rideId, UUID actor) {
        return snapshot(rideId,actor,access(rideId,actor,false));
    }

    @Transactional
    public Snapshot act(UUID rideId, UUID actor, Action action, UUID target, List<UUID> targets, UUID waypoint,
                        long revision, String note) {
        Access access = access(rideId,actor,true);
        if (!"ACTIVE".equals(access.ride().status())) throw conflict("Rejoin plans can only change during an active ride.");
        if (action == Action.PROPOSE && !access.manager()) throw denied("Only the owner or an accepted co-leader can select the stop.");
        List<UUID> riders = affected(actor,action,target,targets);
        if (!access.manager() && (riders.size()!=1 || !actor.equals(riders.get(0)))) throw denied("Only organizers can act on another rider's plan.");
        if ((action == Action.PROPOSE) != (waypoint != null)) throw invalid("Select one saved route waypoint only when proposing a stop.");
        if (revision != 0 && !db.queryForObject("SELECT EXISTS(SELECT 1 FROM rides_schema.rejoin_events WHERE ride_id=? AND revision=?)",
                Boolean.class,rideId,revision)) throw conflict("Unknown plan revision. Refresh the rejoin plan.");
        Candidate stop = waypoint == null ? null : db.query(CANDIDATES + " AND id=?",CANDIDATE,rideId,waypoint)
                .stream().findFirst().orElseThrow(() -> conflict("This saved stop changed. Refresh and choose a current waypoint."));
        for (UUID rider : riders) {
            if (!actor.equals(rider)) requireMember(rideId,rider,access.ride());
            Plan previous = db.query("SELECT * FROM rides_schema.current_rejoin_plans WHERE ride_id=? AND user_id=?",PLAN,rideId,rider)
                    .stream().findFirst().orElse(null);
            if (previous != null && previous.revision()>revision) throw conflict("The rejoin plan changed. Refresh and review the latest stop.");
            transition(rideId,actor,rider,access.manager(),action,previous,stop,note == null || note.isBlank() ? null : note.strip());
        }
        return snapshot(rideId,actor,access);
    }

    private List<UUID> affected(UUID actor, Action action, UUID target, List<UUID> targets) {
        if (targets != null && target != null) throw invalid("Choose either user_id or user_ids.");
        if (targets != null && action!=Action.PROPOSE && action!=Action.CANCEL) throw invalid("This action applies to your own plan.");
        if (targets!=null && new LinkedHashSet<>(targets).size()!=targets.size()) throw invalid("Select each rider once.");
        if (action==Action.PROPOSE && target==null && targets==null) throw invalid("Choose the affected rider.");
        return targets != null ? targets : List.of(target==null ? actor : target);
    }

    private void transition(UUID rideId, UUID actor, UUID rider, boolean manager, Action action, Plan previous,
                            Candidate stop, String note) {
        String current = previous == null ? "NONE" : previous.status();
        boolean ongoing = List.of("REQUESTED","PROPOSED","ACCEPTED").contains(current);
        if (!actor.equals(rider) && action!=Action.PROPOSE && action!=Action.CANCEL)
            throw denied("Only the affected rider can request, agree, decline, or report their arrival.");
        String status = switch (action) {
            case REQUEST -> {
                if (ongoing) throw conflict("This rider already has an ongoing rejoin plan.");
                yield "REQUESTED";
            }
            case PROPOSE -> "PROPOSED";
            case ACCEPT -> {
                if (!"PROPOSED".equals(current)) throw conflict("Review a current proposal before agreeing.");
                yield "ACCEPTED";
            }
            case DECLINE -> {
                if (!List.of("PROPOSED","ACCEPTED").contains(current)) throw conflict("There is no current stop to decline.");
                yield "DECLINED";
            }
            case CANCEL -> {
                if (!manager && !"REQUESTED".equals(current)) throw denied("You can withdraw your request or decline a proposed stop.");
                if (!ongoing) throw conflict("There is no current request or stop to cancel.");
                yield "CANCELLED";
            }
            case ARRIVE -> {
                if (!"ACCEPTED".equals(current)) throw conflict("Only the rider who agreed to a stop can report arrival.");
                yield "ARRIVED";
            }
        };
        UUID planId = ongoing ? previous.id() : UUID.randomUUID();
        boolean fresh = action==Action.REQUEST || action==Action.PROPOSE;
        if (!fresh && previous.waypointId()!=null)
            stop = new Candidate(previous.waypointId(),previous.stopName(),previous.latitude(),previous.longitude());
        db.update("""
                INSERT INTO rides_schema.rejoin_events(ride_id,user_id,plan_id,actor_id,status,waypoint_id,stop_name,latitude,longitude,note,response_note,proposed_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,CASE WHEN ? THEN clock_timestamp() ELSE CAST(? AS timestamptz) END)
                """,rideId,rider,planId,actor,status,stop==null ? null : stop.id(),stop==null ? null : stop.name(),
                stop==null ? null : stop.latitude(),stop==null ? null : stop.longitude(),fresh ? note : previous.note(),
                fresh ? null : note,action==Action.PROPOSE,
                fresh || previous.proposedAt()==null ? null : Timestamp.from(previous.proposedAt()));
    }

    private Access access(UUID rideId, UUID actor, boolean lock) {
        if (actor==null) throw new ResponseStatusException(UNAUTHORIZED,"Sign in to view your rejoin plan.");
        var ride = db.query("SELECT creator_id,status FROM rides_schema.rides WHERE id=?" + (lock ? " FOR UPDATE" : ""),
                (r,n)->new Ride(r.getObject("creator_id",UUID.class),r.getString("status")),rideId)
                .stream().findFirst().orElseThrow(()->new ResponseStatusException(NOT_FOUND,"Ride not found."));
        String role = requireMember(rideId,actor,ride);
        return new Access(ride,actor.equals(ride.owner()) || "CO_LEADER".equals(role));
    }

    private String requireMember(UUID rideId, UUID user, Ride ride) {
        if (user.equals(ride.owner())) return "OWNER";
        return db.queryForList("SELECT role FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=? AND status='ACCEPTED'",
                String.class,rideId,user).stream().findFirst().orElseThrow(()->denied("Accepted ride membership is required."));
    }

    private Snapshot snapshot(UUID rideId, UUID actor, Access access) {
        var plans = access.manager() ? db.query("SELECT * FROM rides_schema.current_rejoin_plans WHERE ride_id=? ORDER BY revision DESC",PLAN,rideId)
                : db.query("SELECT * FROM rides_schema.current_rejoin_plans WHERE ride_id=? AND user_id=?",PLAN,rideId,actor);
        var candidates = db.query(CANDIDATES+" ORDER BY sequence_order,id",CANDIDATE,rideId);
        long revision = db.queryForObject("SELECT coalesce(max(revision),0) FROM rides_schema.rejoin_events WHERE ride_id=?",Long.class,rideId);
        return new Snapshot(access.manager(),revision,access.ride().status(),plans,candidates);
    }

    private static ResponseStatusException conflict(String message) { return new ResponseStatusException(CONFLICT,message); }
    private static ResponseStatusException denied(String message) { return new ResponseStatusException(FORBIDDEN,message); }
    private static ResponseStatusException invalid(String message) { return new ResponseStatusException(BAD_REQUEST,message); }
}
