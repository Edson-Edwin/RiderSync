package com.ridersync.auth.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class OperationalEmail {
    private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(OperationalEmail.class);
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final TransactionTemplate tx;
    private final String apiKey,sender;
    private final URI endpoint;
    private final HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build();
    private final AtomicBoolean active=new AtomicBoolean(false);
    record Work(UUID id,int attempt,String title,String address,String zone,Instant scheduled,boolean previouslyAmbiguous,boolean verified,boolean matchingAddress,boolean withinWindow,boolean enabled,boolean current,boolean suppressed) {}

    public OperationalEmail(JdbcTemplate db,ObjectMapper json,PlatformTransactionManager manager,@Value("${BREVO_API_KEY:}") String apiKey,
            @Value("${EMAIL_FROM:}") String sender,
            @Value("${OPERATIONAL_EMAIL_API_URL:${EMAIL_API_URL:https://api.brevo.com/v3/smtp/email}}") String endpoint) {
        this.db=db; this.json=json; this.tx=new TransactionTemplate(manager); this.apiKey=apiKey; this.sender=sender;
        this.endpoint=URI.create(endpoint);
        if(this.endpoint.getHost()==null || this.endpoint.getRawUserInfo()!=null || this.endpoint.getRawFragment()!=null
                || !("https".equals(this.endpoint.getScheme()) || ("http".equals(this.endpoint.getScheme()) &&
                Set.of("localhost","127.0.0.1","[::1]").contains(this.endpoint.getHost()))))
            throw new IllegalArgumentException("Operational email requires an HTTPS provider endpoint.");
    }

    @Scheduled(fixedDelayString="${app.notifications.poll-ms:15000}",initialDelayString="${app.notifications.initial-delay-ms:15000}")
    public void tick() {
        if(active.compareAndSet(false,true)) Thread.startVirtualThread(()->{
            try { runOnce(); }
            catch(RuntimeException failure) {LOG.warn("Operational notification cycle failed ({})",failure.getClass().getSimpleName());}
            finally {active.set(false);}
        });
    }

    public void runOnce() {
        db.update("""
            WITH due AS (
                SELECT s.*, p.operational_email FROM auth_schema.notice_schedules s JOIN auth_schema.notice_preferences p ON p.user_id=s.recipient_id
                WHERE s.scheduled_at>now() AND s.scheduled_at<=now()+interval '1 day' AND p.reminder_minutes>0
                AND s.scheduled_at<=now()+make_interval(mins=>p.reminder_minutes)
                AND NOT EXISTS(SELECT FROM auth_schema.operational_notices n WHERE n.recipient_id=s.recipient_id AND n.object_type=s.object_type
                    AND n.object_id=s.object_id AND n.kind=upper(s.object_type)||'_REMINDER' AND n.scheduled_at=s.scheduled_at)
                ORDER BY s.scheduled_at,s.recipient_id LIMIT 50 FOR UPDATE OF p,s SKIP LOCKED
            )
            INSERT INTO auth_schema.operational_notices(source_id,recipient_id,kind,object_type,object_id,created_at,scheduled_at,email_status)
            SELECT gen_random_uuid(),recipient_id,upper(object_type)||'_REMINDER',object_type,object_id,now(),scheduled_at,
                CASE WHEN operational_email THEN 'QUEUED' ELSE 'IN_APP_ONLY' END FROM due ON CONFLICT DO NOTHING
            """);
        for(int count=0;count<12;count++) {
            var work=claim();
            if(work==null) return;
            // Serialize consent changes, address changes and schedule cancellation with the
            // bounded provider submission. The notice row remains unlocked for early webhooks.
            tx.executeWithoutResult(ignored->{
                var eligible=db.query("""
                    SELECT p.operational_email AND u.is_active AND u.is_verified AND n.recipient_hash=md5(u.email)
                     AND (n.kind NOT IN ('RIDE_REMINDER','EVENT_REMINDER','BOOKING_REMINDER') OR (p.reminder_minutes>0
                       AND n.scheduled_at>clock_timestamp() AND EXISTS(SELECT FROM auth_schema.notice_schedules s
                        WHERE s.recipient_id=n.recipient_id AND s.object_type=n.object_type AND s.object_id=n.object_id AND s.scheduled_at=n.scheduled_at)))
                    FROM auth_schema.operational_notices n JOIN auth_schema.notice_preferences p ON p.user_id=n.recipient_id
                    JOIN auth_schema.users u ON u.id=p.user_id WHERE n.id=? AND n.attempts=? AND n.email_status='RETRYING'
                    FOR SHARE OF p,u
                    """,(row,i)->row.getBoolean(1),work.id(),work.attempt());
                if(eligible.isEmpty()) return;
                if(!eligible.get(0)) {
                    finish(work,work.previouslyAmbiguous()?"UNCERTAIN":(!work.verified() || !work.matchingAddress()?"FAILED":"IN_APP_ONLY"),null);
                    return;
                }
                deliver(work);
            });
        }
    }

    private Work claim() {
        // Persist the idempotency window and lease before making the external request. A process crash
        // may leave an accepted message with no local response. A retry must reuse the same UUID.
        var list=db.query("""
            WITH due AS (
                SELECT n.id,n.first_attempt,n.recipient_hash,k.title,u.email,u.is_verified,u.is_active,p.operational_email,p.time_zone,
                    n.scheduled_at, (n.kind NOT IN ('RIDE_REMINDER','EVENT_REMINDER','BOOKING_REMINDER') OR
                    (p.reminder_minutes>0 AND n.scheduled_at>now() AND EXISTS(SELECT FROM auth_schema.notice_schedules s
                    WHERE s.recipient_id=n.recipient_id AND s.object_type=n.object_type AND s.object_id=n.object_id AND s.scheduled_at=n.scheduled_at))) AS current
                FROM auth_schema.operational_notices n JOIN auth_schema.users u ON u.id=n.recipient_id
                JOIN auth_schema.notice_preferences p ON p.user_id=u.id JOIN auth_schema.notice_kinds k ON k.kind=n.kind
                WHERE n.email_status IN ('QUEUED','RETRYING') AND n.next_attempt<=now()
                ORDER BY n.next_attempt,n.id LIMIT 1 FOR UPDATE OF n SKIP LOCKED
            )
            UPDATE auth_schema.operational_notices n SET attempts=n.attempts+1,email_status='RETRYING',
                first_attempt=coalesce(n.first_attempt,now()),recipient_hash=coalesce(n.recipient_hash,md5(d.email)),
                next_attempt=now()+interval '1 minute'
            FROM due d WHERE n.id=d.id RETURNING n.id,n.attempts,d.title,d.email,d.time_zone,d.scheduled_at,
                d.first_attempt IS NOT NULL,d.is_verified AND d.is_active,(d.recipient_hash IS NULL OR d.recipient_hash=md5(d.email)),
                (d.first_attempt IS NULL OR d.first_attempt>now()-interval '14 minutes'),d.operational_email,d.current,EXISTS(SELECT FROM auth_schema.notice_email_suppressions b
                    WHERE b.recipient_id=n.recipient_id AND b.recipient_hash=md5(d.email))
            """,(r,i)->{
                var scheduled=r.getTimestamp(6);
                return new Work(r.getObject(1,UUID.class),r.getInt(2),r.getString(3),r.getString(4),r.getString(5),
                        scheduled==null?null:scheduled.toInstant(),r.getBoolean(7),r.getBoolean(8),r.getBoolean(9),
                        r.getBoolean(10),r.getBoolean(11),r.getBoolean(12),r.getBoolean(13));
            });
        return list.isEmpty()?null:list.get(0);
    }

    private void deliver(Work w) {
        if(!w.enabled() || !w.current()) {finish(w,w.previouslyAmbiguous()?"UNCERTAIN":"IN_APP_ONLY",null);return;}
        if(w.suppressed()) {finish(w,w.previouslyAmbiguous()?"UNCERTAIN":"SUPPRESSED",null);return;}
        if(!w.verified() || !w.matchingAddress() || !w.withinWindow() || apiKey.isBlank() || sender.isBlank()) {
            finish(w,w.previouslyAmbiguous()?"UNCERTAIN":"FAILED",null);return;
        }
        String body=w.title()+". Open your RiderSync notification history for the current details.";
        if(w.scheduled()!=null) body+="\nScheduled time: "+OperationalNotices.localTime(w.scheduled(),w.zone());
        String tag="rs-notice-"+w.id();
        var payload=Map.of("sender",Map.of("email",sender),"to",List.of(Map.of("email",w.address())),
            "subject",w.title(),"textContent",body,"tags",List.of(tag),
            "headers",Map.of("idempotencyKey",w.id().toString(),"X-Mailin-custom",tag));
        try {
            var request=HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(8)).header("Content-Type","application/json")
                    .header("api-key",apiKey).POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(payload))).build();
            var response=client.send(request,HttpResponse.BodyHandlers.ofString());
            var code=response.statusCode();
            if(code>=200 && code<300) {
                var data=json.readTree(response.body());
                String id=data==null?"":data.path("messageId").asText("");
                // A 2xx only means the provider accepted the submission. A recipient delivery
                // or bounce requires a separately authenticated provider callback.
                finish(w,"ACCEPTED",validID(id)?id:null);
            } else if(code==400 && isDuplicate(response.body())) {
                finish(w,"ACCEPTED",null);
            } else if(code==429) {
                retry(w,w.previouslyAmbiguous());
            } else if(code==408 || code>=500) {
                retry(w,true);
            } else {
                finish(w,w.previouslyAmbiguous()?"UNCERTAIN":"FAILED",null);
            }
        } catch(InterruptedException e) {
            Thread.currentThread().interrupt(); retry(w,true);
        } catch(IOException e) {
            retry(w,true);
        }
    }

    private boolean isDuplicate(String body) {
        try {var data=json.readTree(body);return data!=null && "duplicate_parameter".equals(data.path("code").asText()) &&
                data.path("message").asText("").toLowerCase(Locale.ROOT).contains("idempotency");}
        catch(IOException ignored) {return false;}
    }

    private void finish(Work w,String status,String providerID) {
        db.update("""
            UPDATE auth_schema.operational_notices SET email_status=?,provider_id=coalesce(provider_id,?)
            WHERE id=? AND attempts=? AND email_status='RETRYING'
            """,status,providerID,w.id(),w.attempt());
    }
    private void retry(Work w,boolean uncertain) {
        if(w.attempt()>=8) {finish(w,uncertain?"UNCERTAIN":"FAILED",null);return;}
        int seconds=Math.min(300,10 << Math.min(5,w.attempt()-1));
        db.update("""
            UPDATE auth_schema.operational_notices SET next_attempt=now()+make_interval(secs=>?),
                first_attempt=CASE WHEN ? THEN first_attempt ELSE NULL END
            WHERE id=? AND attempts=? AND email_status='RETRYING'
            """,seconds,uncertain,w.id(),w.attempt());
    }
    private static boolean validID(String id) {return !id.isBlank() && id.length()<=512;}

    public void callback(JsonNode event) {
        String type=event.path("event").asText("");
        String status=switch(type) {
            case "delivered" -> "DELIVERED";
            case "hard_bounce","soft_bounce","invalid_email","blocked","spam","error" -> "BOUNCED";
            default -> null;
        };
        if(status==null) return;
        String providerID=event.path("message-id").asText("");
        if(!validID(providerID)) return;
        String tag=event.path("X-Mailin-custom").asText("");
        UUID id=tagID(tag);
        if(id==null && event.path("tags").isArray())
            for(var candidate:event.path("tags")) {id=tagID(candidate.asText(""));if(id!=null)break;}
        long seconds=event.path("ts_event").asLong(event.path("ts").asLong(0));
        if(seconds<=0 || seconds>Instant.now().plusSeconds(600).getEpochSecond()) return;
        var time=Timestamp.from(Instant.ofEpochSecond(seconds));
        // Tags identify our pre-existing delivery row even if this callback wins the race
        // with the submission response. Ignore other uses of this Brevo sender.
        db.update("""
            WITH changed AS (
                UPDATE auth_schema.operational_notices SET provider_id=?,email_status=?,callback_at=?
                WHERE ((provider_id=? AND (?::uuid IS NULL OR id=?)) OR (provider_id IS NULL AND id=?)) AND attempts>0 AND
                    (callback_at IS NULL OR callback_at<? OR (callback_at=? AND ?='BOUNCED'))
                RETURNING recipient_id,recipient_hash
            )
            INSERT INTO auth_schema.notice_email_suppressions(recipient_id,recipient_hash)
                SELECT recipient_id,recipient_hash FROM changed WHERE ? AND recipient_hash IS NOT NULL ON CONFLICT DO NOTHING
            """,providerID,status,time,providerID,id,id,id,time,time,status,Set.of("hard_bounce","invalid_email","spam").contains(type));
    }

    static UUID tagID(String tag) {
        if(!tag.startsWith("rs-notice-")) return null;
        String raw=tag.substring(10);
        try {var id=UUID.fromString(raw);return id.toString().equalsIgnoreCase(raw)?id:null;}
        catch(IllegalArgumentException invalid) {return null;}
    }
}
