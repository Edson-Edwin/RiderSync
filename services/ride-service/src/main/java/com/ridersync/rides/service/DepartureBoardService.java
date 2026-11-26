package com.ridersync.rides.service;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class DepartureBoardService {
    private final JdbcTemplate db;
    public DepartureBoardService(JdbcTemplate db) { this.db = db; }

    public record Member(UUID userId, String role, String rsvp, boolean departureConfirmed, boolean leftEarly) {}
    public record FollowUp(UUID id, UUID riderId, UUID assigneeId, String note, boolean resolved) {}
    public record Board(long checkedIn, long joiningLater, long awaitingConfirmation, List<Member> members,
                        List<FollowUp> followUps, boolean canAssign, boolean writable) {}
    public record TaskInput(UUID riderId, UUID assigneeId, String note) {}
    private record Access(String role, String status) {
        boolean writable() { return Set.of("PLANNED","PUBLISHED","ACTIVE").contains(status); }
        boolean canAssign() { return writable() && !"SWEEP".equals(role); }
    }
    private Access access(UUID ride, UUID actor, boolean write) {
        if (actor == null) throw new ResponseStatusException(UNAUTHORIZED);
        if (write) db.queryForList("SELECT id FROM rides_schema.rides WHERE id=? FOR UPDATE",UUID.class,ride);
        var access = db.query("""
            SELECT CASE WHEN creator_id=? THEN 'OWNER' ELSE
                (SELECT role FROM rides_schema.ride_participants WHERE ride_id=r.id AND user_id=? AND status='ACCEPTED') END,
                r.status FROM rides_schema.rides r WHERE r.id=?
            """,
            (rs,n)->new Access(rs.getString(1),rs.getString(2)), actor,actor,ride).stream().findFirst()
            .orElseThrow(()->new ResponseStatusException(NOT_FOUND,"Ride unavailable."));
        if (access.role()==null || !Set.of("OWNER","CO_LEADER","SWEEP").contains(access.role()))
            throw new ResponseStatusException(FORBIDDEN,"Accepted ride leadership is required.");
        if (write && !access.writable()) throw new ResponseStatusException(CONFLICT,"This ride has ended.");
        return access;
    }
    private List<Member> members(UUID ride) {
        return db.query("""
            WITH roster AS (
               SELECT p.user_id,p.role FROM rides_schema.ride_participants p JOIN rides_schema.rides r ON r.id=p.ride_id
               WHERE p.ride_id=? AND p.status='ACCEPTED' AND p.user_id<>r.creator_id
               UNION ALL SELECT creator_id,'OWNER' FROM rides_schema.rides WHERE id=?
               UNION ALL SELECT m.user_id,'FORMER_RIDER' FROM rides_schema.roll_call_members m
                   JOIN rides_schema.rides r ON r.id=m.ride_id
                   JOIN rides_schema.roll_calls c ON c.ride_id=m.ride_id
                   WHERE m.ride_id=? AND NOT m.membership_active AND r.status='ACTIVE' AND m.user_id<>r.creator_id
                     AND (EXISTS(SELECT FROM rides_schema.departure_follow_ups f WHERE f.ride_id=m.ride_id
                                 AND f.rider_id=m.user_id AND NOT f.resolved)
                          OR (NOT m.left_early AND m.rsvp<>'NOT_GOING' AND CASE c.phase
                             WHEN 'DEPARTURE' THEN NOT m.departure_confirmed AND m.rsvp<>'LATE'
                             WHEN 'CHECKPOINT' THEN m.last_checkpoint<>c.checkpoint_number ELSE NOT m.finished END))
            ) SELECT r.user_id,r.role,coalesce(m.rsvp,'UNKNOWN'),coalesce(m.departure_confirmed,false),coalesce(m.left_early,false)
              FROM roster r LEFT JOIN rides_schema.roll_call_members m ON m.ride_id=? AND m.user_id=r.user_id
              ORDER BY r.user_id
            """, (rs,n)->new Member(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getBoolean(4),rs.getBoolean(5)),
            ride,ride,ride,ride);
    }
    private Board snapshot(UUID ride, Access access) {
        var members = members(ride);
        var tasks = db.query("""
            SELECT id,rider_id,assignee_id,note,resolved FROM rides_schema.departure_follow_ups
            WHERE ride_id=? ORDER BY resolved,created_at,id
            """, (rs,n)->new FollowUp(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),
                rs.getObject(3,UUID.class),rs.getString(4),rs.getBoolean(5)), ride);
        long checked=0, late=0, awaiting=0;
        for (Member m:members) {
            if (m.departureConfirmed()) checked++;
            else if (!m.leftEarly() && !"NOT_GOING".equals(m.rsvp())) {
                if ("LATE".equals(m.rsvp())) late++; else awaiting++;
            }
        }
        return new Board(checked,late,awaiting,members,tasks,access.canAssign(),access.writable());
    }
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Board read(UUID ride, UUID actor) { return snapshot(ride,access(ride,actor,false)); }

    @Transactional
    public Board assign(UUID ride, UUID actor, UUID task, TaskInput input) {
        var access = access(ride,actor,true);
        if (!access.canAssign()) throw new ResponseStatusException(FORBIDDEN,"Only a leader can assign follow-ups.");
        if (input == null || input.note()==null || input.note().isBlank() || input.note().strip().length()>400)
            throw new ResponseStatusException(BAD_REQUEST,"Enter a follow-up of 1–400 characters.");
        var roster = members(ride);
        if (roster.stream().noneMatch(p->p.userId().equals(input.riderId())))
            throw new ResponseStatusException(CONFLICT,"Select a current ride member.");
        requireAssignee(roster,input.assigneeId());
        String note = input.note().strip();
        int inserted = db.update("""
            INSERT INTO rides_schema.departure_follow_ups(ride_id,id,rider_id,assignee_id,note) VALUES(?,?,?,?,?)
            ON CONFLICT (ride_id,id) DO NOTHING
            """,ride,task,input.riderId(),input.assigneeId(),note);
        var board = snapshot(ride,access);
        if (inserted==0 && board.followUps().stream().noneMatch(t->t.id().equals(task) &&
            t.riderId().equals(input.riderId()) && input.assigneeId().equals(t.assigneeId()) && note.equals(t.note())))
            throw new ResponseStatusException(CONFLICT,"This follow-up has already been recorded with different details.");
        return board;
    }
    private void requireAssignee(List<Member> members, UUID target) {
        if (members.stream().noneMatch(p->p.userId().equals(target) && Set.of("CO_LEADER","SWEEP").contains(p.role())))
            throw new ResponseStatusException(CONFLICT,"Select an accepted co-leader or sweep.");
    }
    @Transactional
    public Board reassign(UUID ride, UUID actor, UUID task, UUID assignee) {
        var access = access(ride,actor,true);
        if (!access.canAssign()) throw new ResponseStatusException(FORBIDDEN);
        requireAssignee(members(ride),assignee);
        if (db.update("UPDATE rides_schema.departure_follow_ups SET assignee_id=? WHERE ride_id=? AND id=? AND NOT resolved",assignee,ride,task)!=1)
            throw new ResponseStatusException(CONFLICT,"Choose an open follow-up.");
        return snapshot(ride,access);
    }
    @Transactional
    public Board resolve(UUID ride, UUID actor, UUID task, Boolean resolved) {
        var access = access(ride,actor,true);
        if (resolved == null) throw new ResponseStatusException(BAD_REQUEST,"Choose a resolution.");
        if (db.update("""
            UPDATE rides_schema.departure_follow_ups SET resolved=? WHERE ride_id=? AND id=? AND (? OR assignee_id=?)
            """,resolved,ride,task,access.canAssign(),actor)!=1)
            throw new ResponseStatusException(FORBIDDEN,"Only the leader or current assignee can update this follow-up.");
        return snapshot(ride,access);
    }
}
