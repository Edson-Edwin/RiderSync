package com.ridersync.rental.service;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class HandoverPhotoService {
    public record Metadata(UUID id, String contentType, int sizeBytes, Instant createdAt, boolean bound) {}
    public record Photo(UUID id, String contentType, String data) {
        @Override public String toString() { return "Private handover photo " + id; }
    }
    public record Photos(List<Metadata> photos) {}
    private record Audience(boolean party, boolean reviewer) {}

    private static final String COLUMNS = "p.id,p.content_type,octet_length(p.image_bytes),p.created_at,p.first_revision IS NOT NULL";
    private static final String LIVE_PHOTO = "(p.first_revision IS NOT NULL OR p.created_at>clock_timestamp()-interval '24 hours')";
    private static final String VISIBLE = """
            FROM rental_schema.handover_photos p
            WHERE p.booking_id=? AND p.stage=? AND (
                (? AND (p.first_revision IS NOT NULL OR p.uploader_id=?)) OR
                (? AND EXISTS(SELECT FROM rental_schema.handover_disputes d
                    CROSS JOIN LATERAL rental_schema.handover_case_evidence(d.booking_id) allowed
                    JOIN rental_schema.handover_revisions r ON r.stage=allowed.stage AND r.revision=allowed.revision
                    WHERE d.booking_id=p.booking_id AND r.booking_id=p.booking_id AND r.stage=p.stage AND p.id=ANY(r.photo_ids)
                        AND d.assigned_reviewer=? AND d.status='ESCALATED'))
            ) AND
            """ + LIVE_PHOTO;
    private final JdbcTemplate db;
    private final HandoverService handovers;

    public HandoverPhotoService(JdbcTemplate db, HandoverService handovers) {
        this.db = db;
        this.handovers = handovers;
    }

    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "Photo evidence unavailable.");
    }

    private Audience audience(UUID booking, String stage, UUID actor, boolean admin) {
        if (!"PICKUP".equals(stage) && !"RETURN".equals(stage)) throw missing();
        return db.query("""
                SELECT ((b.renter_user_id=? OR l.owner_user_id=?) AND rental_schema.handover_actor_enabled(?,false)),
                       coalesce(? AND d.assigned_reviewer=? AND rental_schema.handover_actor_enabled(?,true)
                        AND d.status='ESCALATED' AND EXISTS(
                           SELECT FROM rental_schema.handover_case_evidence(b.id) allowed WHERE allowed.stage=?
                       ),false)
                FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id
                LEFT JOIN rental_schema.handover_disputes d ON d.booking_id=b.id
                WHERE b.id=? AND coalesce(rental_schema.handover_evidence_expires(b.id),'infinity')>clock_timestamp()
                """, (rs,row)->new Audience(rs.getBoolean(1),rs.getBoolean(2)),actor,actor,actor,admin,actor,actor,stage,booking)
                .stream().filter(a->a.party() || a.reviewer()).findFirst().orElseThrow(HandoverPhotoService::missing);
    }

    /** Check the session and booking before reading or decoding the request body. */
    public void requireUploader(UUID booking, String stage, UUID actor) {
        audience(booking,stage,actor,false);
    }

    private void lockForWrite(UUID booking, String stage, UUID actor) {
        if (db.queryForList("""
                SELECT b.id FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id
                WHERE b.id=? AND (b.renter_user_id=? OR l.owner_user_id=?) FOR UPDATE OF b
                """,UUID.class,booking,actor,actor).isEmpty()) throw missing();
        requireUploader(booking,stage,actor);
    }

    private static Metadata metadata(ResultSet rs, int row) throws SQLException {
        return new Metadata(rs.getObject(1,UUID.class),rs.getString(2),rs.getInt(3),rs.getTimestamp(4).toInstant(),rs.getBoolean(5));
    }

    @Transactional
    public Metadata store(UUID booking, String stage, UUID actor, UUID id, HandoverImage image) {
        lockForWrite(booking,stage,actor);
        String own = " FROM rental_schema.handover_photos p WHERE p.booking_id=? AND p.stage=? AND p.uploader_id=? AND p.id=? AND " + LIVE_PHOTO;
        var replay = db.query("SELECT " + COLUMNS + own + " AND p.image_bytes=? AND p.content_type=?",
                HandoverPhotoService::metadata,booking,stage,actor,id,image.bytes(),image.contentType());
        if (!replay.isEmpty()) return replay.getFirst();

        handovers.requirePhotoStageOpen(booking,actor,stage);
        boolean quota = Boolean.TRUE.equals(db.queryForObject("""
                SELECT count(*) FILTER (WHERE p.first_revision IS NULL)<4 AND count(*)<24
                FROM rental_schema.handover_photos p WHERE p.booking_id=? AND p.stage=? AND p.uploader_id=? AND
                """ + LIVE_PHOTO,Boolean.class,booking,stage,actor));
        if (!quota) throw new ResponseStatusException(HttpStatus.CONFLICT,
                "Photo limit reached for this checklist. Remove an unused draft or use a previously shared photo.");
        var saved = db.query("""
                INSERT INTO rental_schema.handover_photos AS p(id,booking_id,stage,uploader_id,content_type,image_bytes)
                VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING
                """ + COLUMNS,HandoverPhotoService::metadata,id,booking,stage,actor,image.contentType(),image.bytes());
        if (saved.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"This photo ID is already in use. Choose the photo again.");
        return saved.getFirst();
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Photos list(UUID booking, String stage, UUID actor, boolean admin) {
        var access = audience(booking,stage,actor,admin);
        return new Photos(db.query("SELECT " + COLUMNS + " " + VISIBLE + " ORDER BY p.created_at,p.id",
                HandoverPhotoService::metadata,booking,stage,access.party(),actor,access.reviewer(),actor));
    }

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Photo get(UUID booking, String stage, UUID actor, boolean admin, UUID id) {
        var access = audience(booking,stage,actor,admin);
        return db.query("SELECT p.id,p.content_type,p.image_bytes " + VISIBLE + " AND p.id=?",
                (rs,row)-> new Photo(rs.getObject(1,UUID.class),rs.getString(2),Base64.getEncoder().encodeToString(rs.getBytes(3))),
                booking,stage,access.party(),actor,access.reviewer(),actor,id)
                .stream().findFirst().orElseThrow(HandoverPhotoService::missing);
    }

    @Transactional
    public void deleteDraft(UUID booking, String stage, UUID actor, UUID id) {
        lockForWrite(booking,stage,actor);
        if (db.update("""
                DELETE FROM rental_schema.handover_photos
                WHERE booking_id=? AND stage=? AND id=? AND uploader_id=? AND first_revision IS NULL
                """,booking,stage,id,actor)==0) throw missing();
    }

    @Scheduled(fixedDelayString="${ridersync.handover.photo-purge-delay-ms:300000}",initialDelayString="${ridersync.handover.photo-purge-delay-ms:300000}")
    public void purgeExpired() {
        db.queryForObject("SELECT rental_schema.purge_handover_photos()",Integer.class);
    }
}
