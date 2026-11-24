package com.ridersync.rides.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class RidePlanUpdateService {
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final int PAGE=20;
    private final JdbcTemplate db;
    public RidePlanUpdateService(JdbcTemplate db) { this.db=db; }

    public record Update(long version,String kind,Instant createdAt,UUID actorId,JsonNode changes,
                         boolean acknowledged,boolean needsAck,Instant remindedAt) {}
    public record Recipient(UUID userId,Instant acknowledgedAt) {}
    public record Feed(boolean canManage,List<Update> updates,List<Recipient> recipients,Instant nextReminderAt,boolean hasMore) {}
    private record Access(boolean manager,String status) {}

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Feed feed(UUID ride,UUID actor,Long beforeVersion) {
        if(beforeVersion!=null && beforeVersion<=0) throw new ResponseStatusException(BAD_REQUEST,"Use a positive version.");
        return read(ride,actor,beforeVersion,access(ride,actor,false));
    }

    @Transactional
    public Feed acknowledge(UUID ride,UUID actor,long version) {
        var access=access(ride,actor,true);
        requireLatest(ride,version);
        if (db.update("""
                UPDATE rides_schema.ride_plan_receipts SET acknowledged_at=COALESCE(acknowledged_at,clock_timestamp())
                WHERE ride_id=? AND version=? AND user_id=?
                """,ride,version,actor)!=1) throw new ResponseStatusException(FORBIDDEN,"Only a current recipient can acknowledge this update.");
        db.update("DELETE FROM rides_schema.ride_update_push_queue WHERE ride_id=? AND version=? AND user_id=?",ride,version,actor);
        return read(ride,actor,null,access);
    }

    @Transactional
    public Feed remind(UUID ride,UUID actor,long version,UUID requestId) {
        if(requestId==null) throw new ResponseStatusException(BAD_REQUEST,"Provide a reminder request ID.");
        var access=access(ride,actor,true);
        requireManager(access);
        requireLatest(ride,version);
        if (Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rides_schema.ride_plan_resends WHERE ride_id=? AND version=? AND request_id=?)
                """,Boolean.class,ride,version,requestId))) return read(ride,actor,null,access);
        if ("COMPLETED".equals(access.status())) throw new ResponseStatusException(CONFLICT,"This ride is complete.");
        if (!Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM rides_schema.ride_plan_receipts WHERE ride_id=? AND version=? AND acknowledged_at IS NULL)
                """,Boolean.class,ride,version))) return read(ride,actor,null,access);
        if(db.update("""
                UPDATE rides_schema.ride_plan_updates SET last_reminder_at=clock_timestamp()
                WHERE ride_id=? AND version=? AND (last_reminder_at IS NULL OR last_reminder_at<=clock_timestamp()-interval '15 minutes')
                """,ride,version)!=1) throw new ResponseStatusException(TOO_MANY_REQUESTS,"Wait 15 minutes between reminders for this update.");
        db.update("INSERT INTO rides_schema.ride_plan_resends(ride_id,version,request_id) VALUES (?,?,?)",ride,version,requestId);
        db.query("""
                WITH outstanding AS (
                    UPDATE rides_schema.ride_plan_receipts SET reminded_at=clock_timestamp()
                    WHERE ride_id=? AND version=? AND acknowledged_at IS NULL RETURNING ride_id,version,user_id
                )
                SELECT rides_schema.enqueue_plan_notice(ride_id,version,user_id,'RIDE_UPDATE_REMINDER') FROM outstanding
                """,(org.springframework.jdbc.core.RowCallbackHandler) row -> {},ride,version);
        return read(ride,actor,null,access);
    }

    @Transactional
    public Feed cancel(UUID ride,UUID actor,String reason) {
        if(reason==null || reason.isBlank() || reason.strip().length()>300 || reason.indexOf(0)>=0)
            throw new ResponseStatusException(BAD_REQUEST,"Enter a cancellation reason of 1–300 characters.");
        String message="Cancelled · "+reason.strip();
        var access=access(ride,actor,true);
        requireManager(access);
        if ("CANCELLED".equals(access.status())) {
            var saved=db.queryForList("""
                    SELECT changes->0->>'after' FROM rides_schema.ride_plan_updates WHERE ride_id=? AND kind='CANCELLED' ORDER BY version DESC LIMIT 1
                    """,String.class,ride);
            if (!saved.isEmpty() && saved.get(0).equals(message)) return read(ride,actor,null,access);
            throw new ResponseStatusException(CONFLICT,"This ride was already cancelled.");
        }
        if (!List.of("PLANNED","PUBLISHED","ACTIVE").contains(access.status()))
            throw new ResponseStatusException(CONFLICT,"This ride cannot be cancelled.");
        db.update("UPDATE rides_schema.rides SET status='CANCELLED',updated_at=clock_timestamp() WHERE id=?",ride);
        db.queryForObject("""
                SELECT rides_schema.publish_plan_update(?,?,'CANCELLED',jsonb_build_array(jsonb_build_object(
                    'field','STATUS','before',?::text,'after',?::text)))
                """,Long.class,ride,actor,access.status(),message);
        return read(ride,actor,null,access);
    }

    private Access access(UUID ride,UUID actor,boolean lock) {
        if (actor==null) throw new ResponseStatusException(UNAUTHORIZED,"Sign in to see ride updates.");
        // Take the ride lock before reading roles so a waiting request observes
        // any revocation or ownership change that just finished.
        if (lock) db.queryForList("SELECT id FROM rides_schema.rides WHERE id=? FOR UPDATE",UUID.class,ride);
        return db.query("""
                SELECT (r.creator_id=? OR COALESCE(p.role='CO_LEADER',false)) AS manager,r.status
                FROM rides_schema.rides r LEFT JOIN rides_schema.ride_participants p ON p.ride_id=r.id AND p.user_id=? AND p.status='ACCEPTED'
                WHERE r.id=? AND (r.creator_id=? OR p.id IS NOT NULL)
                """,(rs,n)->new Access(rs.getBoolean(1),rs.getString(2)),actor,actor,ride,actor)
                .stream().findFirst().orElseThrow(()->new ResponseStatusException(FORBIDDEN,"Accepted ride membership is required."));
    }
    private static void requireManager(Access access) {
        if (!access.manager()) throw new ResponseStatusException(FORBIDDEN,"Only a leader or co-leader can manage ride updates.");
    }
    private long latest(UUID ride) {
        return db.queryForObject("SELECT COALESCE(max(version),0) FROM rides_schema.ride_plan_updates WHERE ride_id=?",Long.class,ride);
    }
    private void requireLatest(UUID ride,long requested) {
        if(requested<=0 || requested!=latest(ride)) throw new ResponseStatusException(CONFLICT,"The ride plan changed. Review the latest version.");
    }
    private Feed read(UUID ride,UUID actor,Long before,Access access) {
        long latest=latest(ride);
        var rows=db.query("""
                SELECT u.version,u.kind,u.created_at,u.actor_id,u.changes::text,r.user_id,r.acknowledged_at,r.reminded_at
                FROM rides_schema.ride_plan_updates u LEFT JOIN rides_schema.ride_plan_receipts r
                  ON r.ride_id=u.ride_id AND r.version=u.version AND r.user_id=?
                WHERE u.ride_id=? AND u.version<? AND (? OR r.user_id IS NOT NULL) ORDER BY u.version DESC LIMIT ?
                """,(rs,n)->{
                    boolean acknowledged=rs.getTimestamp("acknowledged_at")!=null;
                    return new Update(rs.getLong("version"),rs.getString("kind"),time(rs,"created_at"),rs.getObject("actor_id",UUID.class),
                            parse(rs.getString("changes")),acknowledged,rs.getLong("version")==latest && rs.getObject("user_id")!=null && !acknowledged,
                            time(rs,"reminded_at"));
                },actor,ride,before==null?Long.MAX_VALUE:before,access.manager(),PAGE+1);
        List<Recipient> recipients=access.manager()?db.query("""
                SELECT user_id,acknowledged_at FROM rides_schema.ride_plan_receipts WHERE ride_id=? AND version=? ORDER BY user_id
                """,(rs,n)->new Recipient(rs.getObject(1,UUID.class),time(rs,"acknowledged_at")),ride,latest):List.of();
        Instant next=null;
        if(access.manager() && latest>0) {
            next=db.queryForObject("""
                    SELECT last_reminder_at+interval '15 minutes' AS available FROM rides_schema.ride_plan_updates WHERE ride_id=? AND version=?
                    """,(rs,n)->time(rs,"available"),ride,latest);
        }
        return new Feed(access.manager(),rows.subList(0,Math.min(PAGE,rows.size())),recipients,next,rows.size()>PAGE);
    }
    private static Instant time(ResultSet rs,String column) throws SQLException {
        var value=rs.getTimestamp(column);
        return value==null?null:value.toInstant();
    }
    private static JsonNode parse(String changes) {
        try { return JSON.readTree(changes); } catch(JsonProcessingException e) {throw new IllegalStateException("Invalid stored update",e);}
    }
}
