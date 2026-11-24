package com.ridersync.auth.service;

import java.time.DateTimeException;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class OperationalNotices {
    public record Preferences(Boolean operationalEmail, String timeZone, Integer reminderMinutes) {}
    public record MatrixEntry(String kind,String title,String objectType) {}
    public record Matrix(List<MatrixEntry> items) {}
    public record Notice(UUID id,String kind,String objectType,UUID objectId,String title,Instant createdAt,Instant scheduledAt,String scheduledLocal,String emailStatus) {}
    public record Page(List<Notice> items, boolean hasMore) {}
    private static final DateTimeFormatter LOCAL_TIME=DateTimeFormatter.ofPattern("d MMM uuuu, HH:mm z (VV)",Locale.ENGLISH);
    static String localTime(Instant start,String zone) { return LOCAL_TIME.withZone(ZoneId.of(zone)).format(start); }
    private static final int PAGE_SIZE=30;
    private final JdbcTemplate db;
    public OperationalNotices(JdbcTemplate db) { this.db=db; }

    public Matrix matrix() {
        return new Matrix(db.query("SELECT kind,title,object_type FROM auth_schema.notice_kinds ORDER BY object_type,kind",
                (r,i)->new MatrixEntry(r.getString(1),r.getString(2),r.getString(3))));
    }

    public Page history(UUID user,int page) {
        if (page<0 || page>100000) throw badRequest("Choose a valid notification page.");
        var rows=db.query("""
                SELECT n.id,n.kind,n.object_type,n.object_id,k.title,n.created_at,n.scheduled_at,n.email_status,p.time_zone
                FROM auth_schema.operational_notices n JOIN auth_schema.notice_kinds k ON k.kind=n.kind
                JOIN auth_schema.notice_preferences p ON p.user_id=n.recipient_id
                WHERE n.recipient_id=? ORDER BY n.created_at DESC,n.id DESC LIMIT ? OFFSET ?
                """,(r,i)->{
            var start=r.getTimestamp("scheduled_at");
            return new Notice(r.getObject("id",UUID.class),r.getString("kind"),r.getString("object_type"),
                r.getObject("object_id",UUID.class),r.getString("title"),r.getTimestamp("created_at").toInstant(),
                start==null?null:start.toInstant(),start==null?null:localTime(start.toInstant(),r.getString("time_zone")),r.getString("email_status"));
        },user,PAGE_SIZE+1,(long)page*PAGE_SIZE);
        return new Page(rows.subList(0,Math.min(PAGE_SIZE,rows.size())),rows.size()>PAGE_SIZE);
    }

    public Preferences preferences(UUID user) {
        return db.query("SELECT operational_email,time_zone,reminder_minutes FROM auth_schema.notice_preferences WHERE user_id=?",
                (r,i)->new Preferences(r.getBoolean(1),r.getString(2),r.getInt(3)),user)
                .stream().findFirst().orElse(new Preferences(false,"Asia/Kolkata",0));
    }

    @Transactional
    public Preferences save(UUID user,Preferences value) {
        if (value==null || value.operationalEmail()==null || value.reminderMinutes()==null
            || !Set.of(0,30,60,1440).contains(value.reminderMinutes()) || value.timeZone()==null || value.timeZone().length()>100)
            throw badRequest("Select a time zone, reminder time and email preference.");
        try { ZoneId.of(value.timeZone()); }
        catch (DateTimeException e) { throw badRequest("Choose a valid time zone."); }
        if (!ZoneId.getAvailableZoneIds().contains(value.timeZone())) throw badRequest("Choose a named time zone.");
        db.update("""
            INSERT INTO auth_schema.notice_preferences(user_id,operational_email,time_zone,reminder_minutes) VALUES(?,?,?,?)
            ON CONFLICT(user_id) DO UPDATE SET operational_email=excluded.operational_email,time_zone=excluded.time_zone,
                reminder_minutes=excluded.reminder_minutes
            """,user,value.operationalEmail(),value.timeZone(),value.reminderMinutes());
        db.update("""
            UPDATE auth_schema.operational_notices SET email_status=CASE WHEN attempts=0 THEN 'IN_APP_ONLY' ELSE 'UNCERTAIN' END
            WHERE recipient_id=? AND email_status IN ('QUEUED','RETRYING') AND
                (NOT ? OR (?=0 AND kind IN ('RIDE_REMINDER','EVENT_REMINDER','BOOKING_REMINDER')))
            """,user,value.operationalEmail(),value.reminderMinutes());
        return value;
    }

    private static ResponseStatusException badRequest(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,message);
    }
}
