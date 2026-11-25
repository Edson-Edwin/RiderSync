package com.ridersync.rides.service;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import com.ridersync.rides.service.ClubService.Duty;

@Service
public class ClubDutyService {
    private final ClubService clubs;
    private final JdbcTemplate db;
    private final Clock clock;

    public ClubDutyService(ClubService clubs, JdbcTemplate db, Clock clock) {
        this.clubs = clubs;
        this.db = db;
        this.clock = clock;
    }

    public record Assignment(UUID userId, Duty duty, Instant expiresAt) {}
    public record Audit(long id,String actorName,String targetName,String action,String duty,Instant changedAt,Instant expiresAt) {}
    public record Board(List<Duty> mine, boolean canAssign, List<Assignment> assignments, List<Audit> audit) {}
    public record Volunteer(UUID id, UUID userId, String task, boolean completed) {}
    public record Task(UUID id, UUID userId, String task) {}

    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Board board(UUID club,UUID actor,Long before) {
        var member = clubs.access(club,actor);
        boolean owner = "OWNER".equals(member.role());
        if (!owner && !"ORGANIZER".equals(member.role())) return new Board(member.duties(),false,List.of(),List.of());
        var assignments = db.query("""
                SELECT user_id,duty,expires_at FROM rides_schema.club_duties
                WHERE club_id=? AND (expires_at IS NULL OR expires_at > clock_timestamp())
                ORDER BY duty,user_id
                """,(rs,n)->new Assignment(rs.getObject(1,UUID.class),Duty.valueOf(rs.getString(2)),instant(rs.getTimestamp(3))),club);
        var history = db.query("""
                SELECT h.id,COALESCE(a.display_name,'Former member'),COALESCE(t.display_name,'Former member'),
                    h.action,h.duty,h.changed_at,h.expires_at
                FROM rides_schema.club_role_audit h
                LEFT JOIN rides_schema.club_members a ON a.club_id=h.club_id AND a.user_id=h.actor_id
                LEFT JOIN rides_schema.club_members t ON t.club_id=h.club_id AND t.user_id=h.target_id
                WHERE h.club_id=? AND h.id<? ORDER BY h.id DESC LIMIT 50
                """,(rs,n)->new Audit(rs.getLong(1),rs.getString(2),rs.getString(3),rs.getString(4),rs.getString(5),
                      instant(rs.getTimestamp(6)),instant(rs.getTimestamp(7))),club,before==null?Long.MAX_VALUE:before);
        return new Board(member.duties(),owner,assignments,history);
    }

    @Transactional
    public void assign(UUID club,UUID actor,UUID target,Duty duty,Instant expires) {
        clubs.fenceAccounts(actor,target);
        clubs.requireOwner(club,actor,true);
        requireAccepted(club,target);
        if (actor.equals(target)) throw new ResponseStatusException(BAD_REQUEST,"The owner already holds every duty.");
        if (expires!=null && !expires.isAfter(clock.instant())) throw new ResponseStatusException(BAD_REQUEST,"Choose a future end date.");
        int changed = db.update("""
                INSERT INTO rides_schema.club_duties AS d(club_id,user_id,duty,expires_at) VALUES(?,?,?,?)
                ON CONFLICT (club_id,user_id,duty) DO UPDATE SET expires_at=EXCLUDED.expires_at
                WHERE d.expires_at IS DISTINCT FROM EXCLUDED.expires_at
                """,club,target,duty.name(),expires==null?null:Timestamp.from(expires));
        if (changed!=0) clubs.auditRole(club,actor,target,"ASSIGNED",duty.name(),expires);
    }

    @Transactional
    public void revoke(UUID club,UUID actor,UUID target,Duty duty) {
        clubs.fenceAccounts(actor,target);
        clubs.requireOwner(club,actor,true);
        int changed = db.update("DELETE FROM rides_schema.club_duties WHERE club_id=? AND user_id=? AND duty=?",club,target,duty.name());
        if (changed!=0) clubs.auditRole(club,actor,target,"REVOKED",duty.name(),null);
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public List<Volunteer> volunteers(UUID club,UUID actor) {
        boolean coordinate = clubs.access(club,actor).duties().contains(Duty.VOLUNTEERS);
        return db.query("""
                SELECT id,user_id,task,completed FROM rides_schema.club_volunteer_tasks
                WHERE club_id=? AND (? OR user_id=?) ORDER BY completed,created_at DESC,id
                """,(rs,n)->new Volunteer(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),rs.getString(3),rs.getBoolean(4)),
                club,coordinate,actor);
    }

    @Transactional
    public void assignTask(UUID club,UUID actor,Task task) {
        if (task==null || task.id()==null || task.userId()==null || task.task()==null || task.task().isBlank() || task.task().length()>240)
            throw new ResponseStatusException(BAD_REQUEST,"Choose a member and describe the task in up to 240 characters.");
        clubs.fenceAccounts(actor,task.userId());
        clubs.requireDuty(club,actor,Duty.VOLUNTEERS,true);
        requireAccepted(club,task.userId());
        var inserted=db.update("""
                INSERT INTO rides_schema.club_volunteer_tasks(club_id,id,user_id,task) VALUES(?,?,?,?)
                ON CONFLICT DO NOTHING
                """,club,task.id(),task.userId(),task.task().strip());
        if (inserted==0 && !Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rides_schema.club_volunteer_tasks WHERE club_id=? AND id=? AND user_id=? AND task=?)
                """,Boolean.class,club,task.id(),task.userId(),task.task().strip())))
            throw new ResponseStatusException(CONFLICT,"This task ID is already in use.");
    }

    @Transactional
    public void complete(UUID club,UUID actor,UUID task) {
        clubs.requireMember(club,actor,true);
        boolean coordinate=clubs.hasDuty(club,actor,Duty.VOLUNTEERS);
        if (db.update("UPDATE rides_schema.club_volunteer_tasks SET completed=true WHERE club_id=? AND id=? AND (? OR user_id=?)",
                      club,task,coordinate,actor)==0) throw new ResponseStatusException(NOT_FOUND,"Volunteer task unavailable.");
    }

    private void requireAccepted(UUID club,UUID target) {
        if (!Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rides_schema.club_members WHERE club_id=? AND user_id=? AND status='ACCEPTED')
                """,Boolean.class,club,target))) throw new ResponseStatusException(BAD_REQUEST,"Choose an accepted club member.");
    }

    private static Instant instant(Timestamp value) { return value==null ? null : value.toInstant(); }
}
