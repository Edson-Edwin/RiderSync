package com.ridersync.rental.service;

import java.math.BigDecimal;
import java.sql.Array;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class HandoverService {
    public record Checklist(BigDecimal fuelPercent, BigDecimal odometerKm, String equipment, String damage,
                            List<UUID> photoIds) {}
    public record Evidence(String stage, int revision, Instant recordedAt, String recordedBy, int fuelPercent,
                           int odometerKm, String equipment, String damage, List<UUID> photoIds,
                           Instant ownerAcknowledgedAt, Instant renterAcknowledgedAt) {
        private boolean agreed() { return ownerAcknowledgedAt != null && renterAcknowledgedAt != null; }
    }
    public record CaseInput(String stage, int revision, String note) {}
    public record Note(String note) {}
    public record Action(String action, String by, String note, Instant at, String stage, int revision) {}
    public record Dispute(UUID caseId, String status, boolean assigned, List<Action> history) {}
    public record Summary(UUID bookingId, String bookingStatus, String role, List<Evidence> revisions, Dispute dispute,
                          List<Dispute> previousDisputes, boolean evidenceExpired, Instant expiresAt) {}
    public record QueueItem(UUID bookingId, UUID caseId, String status, boolean assignedToMe, Instant escalatedAt) {}
    public record Queue(List<QueueItem> items, boolean hasMore) {}
    private record Access(UUID owner, UUID renter, String status, String dispute, UUID reviewer, Instant expires,
                          boolean expired, UUID caseId) {
        private void requireCase(UUID expected) {
            if (expected==null || !expected.equals(caseId)) throw conflict("The dispute changed. Refresh and review the current case.");
        }
        private String role(UUID actor, boolean admin) {
            if (owner.equals(actor)) return "OWNER";
            if (renter.equals(actor)) return "RENTER";
            if (admin && actor.equals(reviewer) && "ESCALATED".equals(dispute)) return "REVIEWER";
            throw missing();
        }
        private void requireOpenWindow() {
            if (expired) throw conflict("The retention period for this booking has ended.");
        }
    }

    private final JdbcTemplate db;
    public HandoverService(JdbcTemplate db) { this.db = db; }

    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "Booking evidence unavailable.");
    }
    private static BookingFieldException conflict(String message) {
        return new BookingFieldException(HttpStatus.CONFLICT, "handover", message);
    }
    private static Instant instant(Timestamp value) { return value == null ? null : value.toInstant(); }
    private static List<UUID> ids(Array value) throws SQLException {
        try {
            return List.copyOf(Arrays.asList((UUID[]) value.getArray()));
        } finally {
            value.free();
        }
    }
    private Access access(UUID booking, UUID actor, boolean lock) {
        if (lock) {
            // Acquire the booking lock before reading revisions and the assignment.
            // A separate statement reads a fresh snapshot after a concurrent writer commits.
            if (db.queryForList("SELECT id FROM rental_schema.bookings WHERE id=? FOR UPDATE", UUID.class, booking).isEmpty())
                throw missing();
        }
        return db.query("""
                SELECT l.owner_user_id,b.renter_user_id,b.status,d.status,d.assigned_reviewer,
                       deadline.expires,coalesce(deadline.expires<=clock_timestamp(),false),d.case_id
                FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id
                LEFT JOIN rental_schema.handover_disputes d ON d.booking_id=b.id
                CROSS JOIN LATERAL (SELECT rental_schema.handover_evidence_expires(b.id) AS expires) deadline
                WHERE b.id=? AND rental_schema.handover_actor_enabled(?,false)
                """, (rs,row) -> new Access(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),rs.getString(3),
                rs.getString(4),rs.getObject(5,UUID.class),instant(rs.getTimestamp(6)),rs.getBoolean(7),rs.getObject(8,UUID.class)),
                booking,actor).stream().findFirst().orElseThrow(HandoverService::missing);
    }
    private boolean liveAdmin(UUID actor) {
        return Boolean.TRUE.equals(db.queryForObject("SELECT rental_schema.handover_actor_enabled(?,true)",Boolean.class,actor));
    }
    private static String stage(String stage) {
        if (!"PICKUP".equals(stage) && !"RETURN".equals(stage)) throw new IllegalArgumentException("Choose pickup or return.");
        return stage;
    }
    private static String text(String value, int limit, String field) {
        String result = value == null ? "" : value.strip();
        if (result.isEmpty() || result.codePointCount(0,result.length())>limit || result.codePoints().anyMatch(
                c -> Character.isISOControl(c) && c!='\n' && c!='\r' && c!='\t'))
            throw new IllegalArgumentException("Enter " + field + " of 1 to " + limit + " characters.");
        return result;
    }
    private static int number(BigDecimal value, int max, String field) {
        if (value != null && value.signum()>=0 && value.compareTo(BigDecimal.valueOf(max))<=0) {
            try { return value.intValueExact(); } catch (ArithmeticException ignored) { }
        }
        throw new IllegalArgumentException("Enter a whole " + field + " between 0 and " + max + ".");
    }
    private static List<UUID> photos(List<UUID> value) {
        if (value == null) return List.of();
        if (value.size()>4 || value.stream().anyMatch(Objects::isNull) || new HashSet<>(value).size()!=value.size())
            throw new IllegalArgumentException("Choose up to four distinct photos.");
        return List.copyOf(value);
    }

    private static final String REVISIONS = """
            SELECT r.stage,r.revision,r.recorded_at,r.recorded_by,r.fuel_percent,r.odometer_km,
                   r.equipment,r.damage,r.photo_ids,o.acknowledged_at,t.acknowledged_at
            FROM rental_schema.handover_revisions r
            LEFT JOIN rental_schema.handover_acknowledgments o ON o.booking_id=r.booking_id AND o.stage=r.stage
                AND o.revision=r.revision AND o.party='OWNER'
            LEFT JOIN rental_schema.handover_acknowledgments t ON t.booking_id=r.booking_id AND t.stage=r.stage
                AND t.revision=r.revision AND t.party='RENTER'
            WHERE r.booking_id=?
            """;
    private static Evidence evidence(java.sql.ResultSet rs, int row) throws SQLException {
        return new Evidence(rs.getString(1),rs.getInt(2),instant(rs.getTimestamp(3)),rs.getString(4),
                rs.getInt(5),rs.getInt(6),rs.getString(7),rs.getString(8),ids(rs.getArray(9)),
                instant(rs.getTimestamp(10)),instant(rs.getTimestamp(11)));
    }
    private Evidence latest(UUID booking, String stage) {
        return db.query(REVISIONS+" AND r.stage=? ORDER BY r.revision DESC LIMIT 1",
                HandoverService::evidence,booking,stage).stream().findFirst().orElse(null);
    }
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Summary summary(UUID booking, UUID actor, boolean admin) {
        Access access = access(booking,actor,false);
        String role = access.role(actor,admin && actor.equals(access.reviewer()) && liveAdmin(actor));
        if (access.expired()) return new Summary(booking,access.status(),role,List.of(),null,List.of(),true,access.expires());
        String reviewScope = role.equals("REVIEWER")
                ? " AND (r.stage,r.revision) IN (SELECT stage,revision FROM rental_schema.handover_case_evidence(r.booking_id))"
                : "";
        List<Evidence> revisions = db.query(REVISIONS+reviewScope+" ORDER BY r.stage,r.revision",HandoverService::evidence,booking);
        var histories = new java.util.LinkedHashMap<UUID,List<Action>>();
        if (access.caseId()!=null) {
            // Previous resolved cases belong to the two parties. SQL restricts reviewer reads to their assigned case.
            String caseScope = role.equals("REVIEWER") ? " AND case_id=?" : "";
            Object[] parameters = role.equals("REVIEWER") ? new Object[]{booking,access.caseId()} : new Object[]{booking};
            db.query("""
                    SELECT case_id,action,by_party,note,at,stage,revision
                    FROM rental_schema.handover_dispute_history WHERE booking_id=?
                    """+caseScope+" ORDER BY id", rs -> {
                UUID id = rs.getObject(1,UUID.class);
                histories.computeIfAbsent(id,unused->new java.util.ArrayList<>()).add(new Action(rs.getString(2),rs.getString(3),
                        rs.getString(4),instant(rs.getTimestamp(5)),rs.getString(6),rs.getInt(7)));
            },parameters);
        }
        Dispute dispute = null;
        if (access.caseId()!=null) {
            List<Action> current = histories.getOrDefault(access.caseId(),List.of());
            histories.remove(access.caseId());
            dispute = new Dispute(access.caseId(),access.dispute(),access.reviewer()!=null && liveAdmin(access.reviewer()),current);
        }
        var previous = histories.entrySet().stream().map(h -> new Dispute(h.getKey(),"RESOLVED",false,h.getValue())).toList();
        return new Summary(booking,access.status(),role,revisions,dispute,previous,false,access.expires());
    }

    private void stageOpen(UUID booking, Access access, String stage) {
        boolean allowed = stage.equals("PICKUP") ? (access.status().equals("CONFIRMED") || access.status().equals("ACTIVE"))
                && latest(booking,"RETURN")==null : access.status().equals("ACTIVE") || access.status().equals("COMPLETED");
        if (!allowed) throw conflict("This checklist is closed for the current booking stage.");
    }
    // Called by the staged photo writer inside the same booking-row transaction.
    void requirePhotoStageOpen(UUID booking, UUID actor, String stage) {
        Access access = access(booking,actor,false);
        access.role(actor,false);
        access.requireOpenWindow();
        stageOpen(booking,access,stage(stage));
        Evidence current = latest(booking,stage);
        if (current!=null && current.agreed()) throw conflict("The jointly acknowledged checklist is final.");
    }
    @Transactional
    public void submit(UUID booking, UUID actor, String stage, int revision, Checklist input) {
        Access access = access(booking,actor,true);
        String role = access.role(actor,false);
        access.requireOpenWindow();
        stage(stage);
        if (revision<1 || input==null) throw new IllegalArgumentException("Supply a checklist and a positive revision.");
        int fuel = number(input.fuelPercent(),100,"fuel percentage");
        int odometer = number(input.odometerKm(),9999999,"odometer reading");
        String equipment = text(input.equipment(),500,"equipment details");
        String damage = text(input.damage(),500,"condition and damage details");
        List<UUID> photos = photos(input.photoIds());
        Evidence old = latest(booking,stage);
        if (old!=null && old.revision()==revision && old.recordedBy().equals(role) && old.fuelPercent()==fuel
                && old.odometerKm()==odometer && old.equipment().equals(equipment) && old.damage().equals(damage)
                && old.photoIds().equals(photos)) return;
        stageOpen(booking,access,stage);
        if (revision!=(old==null ? 1 : old.revision()+1) || (old!=null && old.agreed()))
            throw conflict("Refresh and review the latest checklist. A jointly acknowledged version is final.");
        if (stage.equals("RETURN")) {
            Evidence pickup = latest(booking,"PICKUP");
            if (pickup!=null && odometer<pickup.odometerKm()) throw conflict("Return odometer cannot precede the pickup reading.");
        }
        db.update("""
                INSERT INTO rental_schema.handover_evidence_windows(booking_id,expires_at)
                VALUES(?,rental_schema.handover_evidence_expires(?)) ON CONFLICT DO NOTHING
                """,booking,booking);
        db.update("""
                INSERT INTO rental_schema.handover_revisions
                    (booking_id,stage,revision,recorded_by,fuel_percent,odometer_km,equipment,damage,photo_ids)
                VALUES(?,?,?,?,?,?,?,?,?::uuid[])
                """,booking,stage,revision,role,fuel,odometer,equipment,damage,pgArray(photos));
        if (!photos.isEmpty()) {
            try {
                db.queryForObject("SELECT rental_schema.bind_handover_photos(?,?,?,?,?::uuid[])",Object.class,
                        booking,stage,revision,actor,pgArray(photos));
            } catch (org.springframework.dao.DataAccessException problem) {
                if (problem.getMostSpecificCause() instanceof SQLException sql && "22023".equals(sql.getSQLState()))
                    throw new BookingFieldException(HttpStatus.BAD_REQUEST,"photoIds","One or more photos are unavailable for this checklist.");
                throw problem;
            }
        }
    }
    private static String pgArray(List<UUID> ids) {
        return "{" + String.join(",",ids.stream().map(UUID::toString).toList()) + "}";
    }
    @Transactional
    public void acknowledge(UUID booking, UUID actor, String stage, int revision) {
        Access access = access(booking,actor,true);
        String role = access.role(actor,false);
        access.requireOpenWindow();
        Evidence current = latest(booking,stage(stage));
        if (current==null || current.revision()!=revision) throw conflict("Review the latest checklist before acknowledging.");
        if ((role.equals("OWNER") && current.ownerAcknowledgedAt()!=null) ||
                (role.equals("RENTER") && current.renterAcknowledgedAt()!=null)) return;
        stageOpen(booking,access,stage);
        if (access.owner().equals(access.renter())) throw conflict("A handover requires two distinct people.");
        db.update("INSERT INTO rental_schema.handover_acknowledgments(booking_id,stage,revision,party) VALUES(?,?,?,?)",
                booking,stage,revision,role);
        if (stage.equals("RETURN") && (current.ownerAcknowledgedAt()!=null || current.renterAcknowledgedAt()!=null)) {
            db.update("UPDATE rental_schema.handover_evidence_windows SET returned_at=clock_timestamp() WHERE booking_id=?",booking);
            db.update("UPDATE rental_schema.handover_evidence_windows SET expires_at=rental_schema.handover_evidence_expires(?) WHERE booking_id=?",
                    booking,booking);
        }
    }
    private void log(UUID booking, String action, String role, String note) {
        db.update("INSERT INTO rental_schema.handover_dispute_history(booking_id,action,by_party,note) VALUES(?,?,?,?)",
                booking,action,role,note);
    }
    private boolean logged(UUID caseId, String action, String role, String note) {
        return Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rental_schema.handover_dispute_history
                WHERE case_id=? AND action=? AND by_party=? AND note=?)
                """,Boolean.class,caseId,action,role,note));
    }
    @Transactional
    public void open(UUID booking, UUID actor, CaseInput input) {
        Access access = access(booking,actor,true);
        String role = access.role(actor,false);
        access.requireOpenWindow();
        if (input==null) throw new IllegalArgumentException("Choose a checklist revision and explain the dispute.");
        String stage = stage(input.stage());
        String note = text(input.note(),1000,"dispute details");
        var prior = db.queryForList("""
                SELECT case_id FROM rental_schema.handover_dispute_history
                WHERE booking_id=? AND stage=? AND revision=? AND action='OPENED'
                """,UUID.class,booking,stage,input.revision());
        if (!prior.isEmpty()) {
            if (prior.getFirst().equals(access.caseId()) && logged(access.caseId(),"OPENED",role,note)) return;
            throw conflict("This checklist revision already has a recorded dispute.");
        }
        if (access.dispute()!=null) {
            if (!"RESOLVED".equals(access.dispute())) throw conflict("Resolve the current dispute before starting another.");
            // Prior history references immutable revisions, so replacing the current queue row preserves every earlier action.
            db.update("DELETE FROM rental_schema.handover_disputes WHERE booking_id=? AND case_id=?",booking,access.caseId());
        }
        int created = db.update("""
                INSERT INTO rental_schema.handover_disputes(booking_id,status,stage,revision)
                SELECT booking_id,'OPEN',stage,revision FROM rental_schema.handover_revisions
                WHERE booking_id=? AND stage=? AND revision=?
                """,booking,stage,input.revision());
        if (created==0) throw conflict("Select an existing checklist revision as the evidence.");
        log(booking,"OPENED",role,note);
    }
    @Transactional
    public void escalate(UUID booking, UUID caseId, UUID actor, Note input) {
        Access access = access(booking,actor,true);
        String role = access.role(actor,false);
        access.requireCase(caseId);
        access.requireOpenWindow();
        String note = text(input==null ? null : input.note(),1000,"escalation details");
        if (!"OPEN".equals(access.dispute())) {
            if (logged(caseId,"ESCALATED",role,note)) return;
            throw conflict("Only an open dispute can be escalated.");
        }
        db.update("UPDATE rental_schema.handover_disputes SET status='ESCALATED',escalated_at=clock_timestamp() WHERE booking_id=?",booking);
        log(booking,"ESCALATED",role,note);
    }
    @Transactional
    public void respond(UUID booking, UUID caseId, UUID actor, boolean admin, UUID responseId, Note input) {
        Access access = access(booking,actor,true);
        String role = access.role(actor,admin && actor.equals(access.reviewer()) && liveAdmin(actor));
        access.requireCase(caseId);
        access.requireOpenWindow();
        String note = text(input==null ? null : input.note(),1000,"response details");
        if (!"OPEN".equals(access.dispute()) && !"ESCALATED".equals(access.dispute()))
            throw conflict("Responses are accepted only while the dispute is open.");
        int created = db.update("""
                INSERT INTO rental_schema.handover_dispute_history(booking_id,action,by_party,note,response_id)
                VALUES(?,'RESPONDED',?,?,?) ON CONFLICT(case_id,response_id) WHERE response_id IS NOT NULL DO NOTHING
                """,booking,role,note,responseId);
        if (created==0 && !Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rental_schema.handover_dispute_history
                WHERE case_id=? AND response_id=? AND by_party=? AND note=?)
                """,Boolean.class,caseId,responseId,role,note))) throw conflict("That response identifier was already used.");
    }

    // SecurityConfig requires ROLE_ADMIN for the entire /rent/admin subtree. The queue deliberately
    // exposes only the booking reference and escalation time; every detail read rechecks assignment.
    public Queue queue(UUID actor, int page) {
        if (page<0 || page>100000) throw new IllegalArgumentException("Invalid support page.");
        var rows = db.query("""
                SELECT d.booking_id,d.status,coalesce(d.assigned_reviewer=?,false),d.escalated_at,d.case_id
                FROM rental_schema.handover_disputes d JOIN rental_schema.bookings b ON b.id=d.booking_id
                JOIN rental_schema.rental_listings l ON l.id=b.listing_id
                WHERE d.status='ESCALATED' AND (d.assigned_reviewer=? OR NOT rental_schema.handover_actor_enabled(d.assigned_reviewer,true))
                  AND b.renter_user_id<>? AND l.owner_user_id<>? AND rental_schema.handover_actor_enabled(?,true)
                ORDER BY d.escalated_at,d.booking_id LIMIT 51 OFFSET ?
                """,(rs,row)->new QueueItem(rs.getObject(1,UUID.class),rs.getObject(5,UUID.class),rs.getString(2),rs.getBoolean(3),
                instant(rs.getTimestamp(4))),actor,actor,actor,actor,actor,page*50);
        return new Queue(List.copyOf(rows.subList(0,Math.min(rows.size(),50))),rows.size()>50);
    }
    @Transactional
    public void claim(UUID booking, UUID caseId, UUID actor) {
        Access access = access(booking,actor,true);
        if (!liveAdmin(actor) || !"ESCALATED".equals(access.dispute()) || access.owner().equals(actor) || access.renter().equals(actor))
            throw missing();
        access.requireCase(caseId);
        if (actor.equals(access.reviewer())) return;
        if (access.reviewer()!=null) {
            if (liveAdmin(access.reviewer())) throw conflict("Another support reviewer already claimed this case.");
            db.update("UPDATE rental_schema.handover_disputes SET assigned_reviewer=NULL WHERE booking_id=? AND assigned_reviewer=?",
                    booking,access.reviewer());
        }
        db.update("UPDATE rental_schema.handover_disputes SET assigned_reviewer=? WHERE booking_id=?",actor,booking);
        log(booking,"CLAIMED","REVIEWER",null);
    }
    @Transactional
    public void resolve(UUID booking, UUID caseId, UUID actor, Note input) {
        Access access = access(booking,actor,true);
        if (!actor.equals(access.reviewer()) || !liveAdmin(actor) || access.owner().equals(actor) || access.renter().equals(actor)) throw missing();
        access.requireCase(caseId);
        access.requireOpenWindow();
        String decision = text(input==null ? null : input.note(),1000,"resolution details");
        if (!"ESCALATED".equals(access.dispute())) {
            if ("RESOLVED".equals(access.dispute()) && logged(caseId,"RESOLVED","REVIEWER",decision)) return;
            throw conflict("This dispute is closed.");
        }
        int updated = db.update("""
                UPDATE rental_schema.handover_disputes SET status='RESOLVED',resolved_at=clock_timestamp()
                WHERE booking_id=? AND status='ESCALATED' AND assigned_reviewer=? AND rental_schema.handover_actor_enabled(?,true)
                """,booking,actor,actor);
        if (updated!=1) throw missing();
        log(booking,"RESOLVED","REVIEWER",decision);
    }

    @Scheduled(fixedDelayString="${ridersync.handover.retention-delay-ms:60000}")
    @Transactional
    public void eraseExpired() {
        // Same booking lock order as user actions. Re-evaluate the deadline under the lock.
        List<UUID> due = db.queryForList("""
                SELECT b.id FROM rental_schema.handover_evidence_windows w JOIN rental_schema.bookings b ON b.id=w.booking_id
                WHERE w.erased_at IS NULL AND w.expires_at<=clock_timestamp()
                ORDER BY w.expires_at,w.booking_id LIMIT 25 FOR UPDATE OF b SKIP LOCKED
                """,UUID.class);
        for (UUID booking : due) {
            int marked = db.update("""
                    UPDATE rental_schema.handover_evidence_windows SET erased_at=rental_schema.handover_evidence_expires(?)
                    WHERE booking_id=? AND erased_at IS NULL AND rental_schema.handover_evidence_expires(?)<=clock_timestamp()
                    """,booking,booking,booking);
            if (marked==1) {
                // Cascades remove acknowledgments and all dispute notes. The tombstone keeps the
                // deadline stable for separately staged photos and prevents later evidence creation.
                db.update("DELETE FROM rental_schema.handover_revisions WHERE booking_id=?",booking);
            }
        }
    }
}
