package com.ridersync.rides.service;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class ClubIncidentService {
    public record Intake(String category, String description, UUID subjectId, UUID reviewerId) {}
    public record Report(UUID id, String category, String description, UUID subjectId, UUID reviewerId,
                         UUID reporterId, String response, Instant createdAt, Instant respondedAt) {}
    private static final Set<String> CATEGORIES = Set.of("UNSAFE_RIDING", "HARASSMENT", "NEAR_MISS");
    private final JdbcTemplate db;
    private final ClubService clubs;

    public ClubIncidentService(JdbcTemplate db, ClubService clubs) { this.db = db; this.clubs = clubs; }

    @Transactional
    public List<Report> list(UUID club, UUID actor) {
        clubs.requireMember(club,actor,false);
        return recordReads(club, actor, visible(club,actor,null));
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public List<Report> summaries(UUID club,UUID actor,int page) {
        clubs.requireMember(club,actor,false);
        if(page<0) throw bad("Page must be zero or greater.");
        return query(club,actor,null,true,25,25L*page);
    }

    @Transactional
    public Report detail(UUID club,UUID actor,UUID id) {
        clubs.requireMember(club,actor,false);
        return recordReads(club, actor, visible(club,actor,id)).stream().findFirst().orElseThrow(ClubIncidentService::missing);
    }

    private List<Report> recordReads(UUID club, UUID actor, List<Report> reports) {
        var assigned = reports.stream().filter(report -> actor.equals(report.reviewerId())).toList();
        if (!assigned.isEmpty()) {
            db.batchUpdate("""
                    INSERT INTO rides_schema.club_incident_access(report_id,club_id,reviewer_id,access_day)
                    VALUES(?,?,?,(statement_timestamp() AT TIME ZONE 'UTC')::date)
                    ON CONFLICT (report_id,reviewer_id,access_day) DO UPDATE
                    SET last_read_at=clock_timestamp(),read_count=club_incident_access.read_count+1
                    """, assigned, 25, (statement, report) -> {
                statement.setObject(1, report.id());
                statement.setObject(2, club);
                statement.setObject(3, actor);
            });
        }
        return reports;
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelayString = "PT1H", initialDelayString = "PT1H")
    public void purgeAccessHistory() {
        db.update("DELETE FROM rides_schema.club_incident_access WHERE last_read_at < now() - interval '90 days'");
    }

    private List<Report> visible(UUID club,UUID actor,UUID id) {
        return query(club,actor,id,false,null,0);
    }

    private List<Report> query(UUID club, UUID actor, UUID id,boolean summary,Integer limit,long offset) {
        return db.query("""
            SELECT i.id,i.category,CASE WHEN ? THEN NULL ELSE i.description END,i.subject_id,i.reviewer_id,i.reporter_id,
                   CASE WHEN ? THEN NULL ELSE i.response END,i.created_at,i.responded_at
            FROM rides_schema.club_incidents i
            JOIN rides_schema.club_members m ON m.club_id=i.club_id AND m.user_id=? AND m.status='ACCEPTED'
            WHERE i.club_id=? AND (i.reporter_id=m.user_id OR
                (i.reviewer_id=m.user_id AND i.subject_id IS DISTINCT FROM m.user_id
                 AND (i.alternate OR m.role IN ('OWNER','ORGANIZER'))))
              AND (CAST(? AS uuid) IS NULL OR i.id=?)
            ORDER BY i.created_at DESC,i.id LIMIT ? OFFSET ?
            """, (r,n) -> new Report(r.getObject(1,UUID.class),r.getString(2),r.getString(3),
                r.getObject(4,UUID.class),r.getObject(5,UUID.class),r.getObject(6,UUID.class),r.getString(7),
                r.getTimestamp(8).toInstant(),r.getTimestamp(9)==null?null:r.getTimestamp(9).toInstant()),
                summary,summary,actor,club,id,id,limit,offset);
    }

    @Transactional
    public void submit(UUID club, UUID actor, UUID id, Intake input) {
        clubs.requireMember(club,actor,true);
        if (input.category()==null || !CATEGORIES.contains(input.category())) throw bad("Choose a report category.");
        String description = body(input.description());
        if (input.subjectId()!=null && !accepted(club,input.subjectId())) throw bad("Choose a current club member.");
        var rows = visible(club,actor,id);
        if (!rows.isEmpty()) {
            Report previous = rows.get(0);
            if (actor.equals(previous.reporterId()) && input.category().equals(previous.category())
                && Objects.equals(input.subjectId(),previous.subjectId()) && description.equals(previous.description())
                && Objects.equals(input.reviewerId(), previous.reviewerId())) return;
            throw new ResponseStatusException(CONFLICT,"This report request has changed.");
        }
        boolean alternate = validateReviewer(club,actor,input.subjectId(),input.reviewerId());
        int saved = db.update("""
            INSERT INTO rides_schema.club_incidents(id,club_id,reporter_id,subject_id,reviewer_id,alternate,category,description)
              VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING
            """,id,club,actor,input.subjectId(),input.reviewerId(),alternate,input.category(),description);
        if (saved==0) throw new ResponseStatusException(CONFLICT,"Use a new report ID.");
    }

    @Transactional
    public void reassign(UUID club, UUID actor, UUID id, UUID reviewer) {
        clubs.requireMember(club,actor,true);
        Report report = visible(club,actor,id).stream().filter(r -> actor.equals(r.reporterId())).findFirst()
            .orElseThrow(ClubIncidentService::missing);
        if (report.respondedAt()!=null) throw new ResponseStatusException(CONFLICT,"A response has already been recorded.");
        boolean alternate = validateReviewer(club,actor,report.subjectId(),reviewer);
        db.update("UPDATE rides_schema.club_incidents SET reviewer_id=?,alternate=? WHERE club_id=? AND id=?",
                reviewer,alternate,club,id);
    }

    @Transactional
    public void respond(UUID club, UUID actor, UUID id, String raw) {
        clubs.requireMember(club,actor,true);
        String reply = body(raw);
        Report report = visible(club,actor,id).stream().filter(r -> actor.equals(r.reviewerId())).findFirst()
            .orElseThrow(ClubIncidentService::missing);
        if (report.respondedAt()!=null) {
            if (reply.equals(report.response())) return;
            throw new ResponseStatusException(CONFLICT,"A response has already been recorded.");
        }
        db.update("UPDATE rides_schema.club_incidents SET response=?,responded_at=clock_timestamp() WHERE club_id=? AND id=?",
                reply,club,id);
    }

    private boolean validateReviewer(UUID club, UUID reporter, UUID subject, UUID reviewer) {
        var officers = db.queryForList("""
            SELECT user_id FROM rides_schema.club_members WHERE club_id=? AND status='ACCEPTED'
              AND role IN ('OWNER','ORGANIZER') AND user_id<>? AND user_id IS DISTINCT FROM CAST(? AS uuid)
            """,UUID.class,club,reporter,subject);
        if (reviewer==null && officers.isEmpty() && !Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM rides_schema.club_members WHERE club_id=? AND status='ACCEPTED'
              AND user_id<>? AND user_id IS DISTINCT FROM CAST(? AS uuid))
            """,Boolean.class,club,reporter,subject))) return false;
        if (reviewer==null || reviewer.equals(reporter) || reviewer.equals(subject) || !accepted(club,reviewer))
            throw bad("Choose another accepted member to review this report.");
        if (!officers.isEmpty() && !officers.contains(reviewer))
            throw bad("Choose an eligible officer to review this report.");
        return officers.isEmpty();
    }

    private boolean accepted(UUID club, UUID member) {
        return Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM rides_schema.club_members WHERE club_id=? AND user_id=? AND status='ACCEPTED')
            """,Boolean.class,club,member));
    }

    private static String body(String value) {
        if (value==null || value.isBlank() || value.strip().length()>3000) throw bad("Enter between 1 and 3,000 characters.");
        return value.strip();
    }
    private static ResponseStatusException bad(String text) { return new ResponseStatusException(BAD_REQUEST,text); }
    private static ResponseStatusException missing() { return new ResponseStatusException(NOT_FOUND,"Report unavailable."); }
}
