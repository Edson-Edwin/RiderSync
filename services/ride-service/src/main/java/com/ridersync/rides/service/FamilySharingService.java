package com.ridersync.rides.service;

import com.ridersync.rides.client.AuthServiceClient;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class FamilySharingService {
    public record Viewer(UUID id, String email) {}
    public record OwnerSession(UUID id, UUID rideId, Instant expiresAt, List<Viewer> viewers) {}
    public record Invitation(UUID id, Instant expiresAt, String riderName) {}
    public record Point(double latitude, double longitude, Instant measuredAt, Instant validUntil) {}
    public record SharedLocation(UUID id, String riderName, Instant expiresAt, Point point) {}
    private static final Pattern EMAIL = Pattern.compile("[^\\s@]+@[^\\s@]+\\.[^\\s@]+");
    private static final String INVITED = """
            FROM rides_schema.active_family_shares s JOIN rides_schema.family_share_viewers v ON v.session_id=s.id
            WHERE v.viewer_id=?
            """;
    private final JdbcTemplate db;
    private final AuthServiceClient directory;
    private final TransactionTemplate tx;

    public FamilySharingService(JdbcTemplate db, AuthServiceClient directory, PlatformTransactionManager manager) {
        this.db = db;
        this.directory = directory;
        this.tx = new TransactionTemplate(manager);
    }

    public OwnerSession start(UUID ride, UUID user, UUID key, List<String> supplied, Integer minutes) {
        if (key == null || supplied == null || supplied.isEmpty() || supplied.size()>5 || minutes == null
                || !Set.of(15,30,60).contains(minutes)) throw new ResponseStatusException(BAD_REQUEST,"Choose 1–5 viewers and 15, 30 or 60 minutes.");
        // The existing account directory uses exact-case email identity. Lowercasing the
        // lookup can select a different legacy account whose email differs only by case.
        var emails = new TreeSet<String>();
        var distinct = new TreeSet<String>(String.CASE_INSENSITIVE_ORDER);
        for (String value : supplied) {
            String email = value == null ? "" : value.trim();
            if (email.length()>254 || !EMAIL.matcher(email).matches() || !distinct.add(email)) {
                throw new ResponseStatusException(BAD_REQUEST,"Enter distinct, complete email addresses.");
            }
            emails.add(email);
        }
        String membership = """
                SELECT r.id FROM rides_schema.rides r JOIN rides_schema.ride_participants p ON p.ride_id=r.id
                WHERE r.id=? AND p.user_id=? AND p.status='ACCEPTED' AND r.status='ACTIVE'
                """;
        if (db.queryForList(membership,UUID.class,ride,user).isEmpty()) throw unavailable();
        byte[] digest;
        try {
            digest = MessageDigest.getInstance("SHA-256").digest((minutes + "\n" + String.join("\n",emails)).getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
        // Lookups take place before taking a JDBC connection/ride lock. A retry
        // can still recover an existing session after an invitee changes email.
        OwnerSession existing = tx.execute(t -> replay(ride,user,key,digest));
        if (existing != null) return existing;
        var viewers = new LinkedHashMap<UUID,String>();
        for (String email : emails) {
            Map<String,Object> person = directory.getUserByEmail(email);
            var id = verifiedId(person);
            if (id == null || id.equals(user) || !email.equals(person.get("email"))
                    || viewers.putIfAbsent(id,email) != null) {
                throw new ResponseStatusException(BAD_REQUEST,"Unable to share with the selected accounts.");
            }
        }
        return tx.execute(t -> {
            if (db.queryForList(membership + " FOR UPDATE OF r,p",UUID.class,ride,user).isEmpty()) throw unavailable();
            var repeated = replay(ride,user,key,digest);
            if (repeated != null) return repeated;
            if (current(ride,user) != null) throw new ResponseStatusException(CONFLICT,"Stop the current sharing session before starting another.");
            UUID id = db.queryForObject("""
                    INSERT INTO rides_schema.family_share_sessions(ride_id,source_id,request_id,request_digest,expires_at)
                    VALUES(?,?,?,?,statement_timestamp() + ? * interval '1 minute') RETURNING id
                    """,UUID.class,ride,user,key,digest,minutes);
            viewers.forEach((viewer,email) -> db.update("INSERT INTO rides_schema.family_share_viewers(session_id,viewer_id,email) VALUES(?,?,?)",id,viewer,email));
            return owner(id);
        });
    }

    private OwnerSession replay(UUID ride, UUID user, UUID key, byte[] digest) {
        var rows = db.queryForList("""
                SELECT id,request_digest FROM rides_schema.family_share_sessions WHERE ride_id=? AND source_id=? AND request_id=? FOR UPDATE
                """,ride,user,key);
        if (rows.isEmpty()) return null;
        if (!Arrays.equals(digest,(byte[])rows.get(0).get("request_digest"))) throw new ResponseStatusException(CONFLICT,"This request ID belongs to another selection.");
        var original = owner((UUID)rows.get(0).get("id"));
        if (original == null) throw new ResponseStatusException(GONE,"That sharing session has ended.");
        return original;
    }

    @Transactional(readOnly = true)
    public OwnerSession current(UUID ride, UUID user) {
        var ids = db.queryForList("SELECT id FROM rides_schema.active_family_shares WHERE ride_id=? AND source_id=?",UUID.class,ride,user);
        return ids.isEmpty() ? null : owner(ids.get(0));
    }

    private OwnerSession owner(UUID id) {
        var rows = db.queryForList("""
                SELECT s.ride_id,s.expires_at,v.viewer_id,v.email FROM rides_schema.active_family_shares s
                JOIN rides_schema.family_share_viewers v ON v.session_id=s.id WHERE s.id=? ORDER BY v.email
                """,id);
        if (rows.isEmpty()) return null;
        return new OwnerSession(id,(UUID)rows.get(0).get("ride_id"),instant(rows.get(0),"expires_at"),
                rows.stream().map(v -> new Viewer((UUID)v.get("viewer_id"),(String)v.get("email"))).toList());
    }

    public void report(UUID ride, UUID id, UUID user, Double lat, Double lon, Instant measured) {
        if (lat==null || lon==null || !Double.isFinite(lat) || !Double.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180 || measured==null
                || measured.isBefore(Instant.EPOCH) || measured.isAfter(Instant.now().plusSeconds(60))) {
            throw new ResponseStatusException(BAD_REQUEST,"A fresh timed location is required.");
        }
        var time = Timestamp.from(measured);
        int changed = db.update("""
                UPDATE rides_schema.family_share_sessions s SET latitude=?,longitude=?,measured_at=?
                WHERE id=? AND ride_id=? AND source_id=? AND ended_at IS NULL AND expires_at>clock_timestamp()
                  AND EXISTS(SELECT 1 FROM rides_schema.active_family_shares a WHERE a.id=s.id)
                  AND ? >= created_at AND ? BETWEEN clock_timestamp()-interval '30 seconds' AND clock_timestamp()
                  AND (measured_at IS NULL OR measured_at < ? OR (measured_at=? AND latitude=? AND longitude=?))
                """,lat,lon,time,id,ride,user,time,time,time,time,lat,lon);
        if (changed == 0) throw new ResponseStatusException(CONFLICT,"No current session accepts this location.");
    }

    public void stop(UUID ride, UUID id, UUID user) {
        int changed = db.update("""
                UPDATE rides_schema.family_share_sessions SET ended_at=coalesce(ended_at,clock_timestamp()),latitude=NULL,longitude=NULL,measured_at=NULL
                WHERE id=? AND ride_id=? AND source_id=?
                """,id,ride,user);
        if (changed == 0) throw unavailable();
    }

    @Transactional
    public void revoke(UUID ride, UUID id, UUID user, UUID viewer) {
        if (db.queryForList("SELECT id FROM rides_schema.family_share_sessions WHERE id=? AND ride_id=? AND source_id=? FOR UPDATE",
                UUID.class,id,ride,user).isEmpty()) throw unavailable();
        db.update("DELETE FROM rides_schema.family_share_viewers WHERE session_id=? AND viewer_id=?",id,viewer);
    }

    public List<Invitation> invitations(UUID viewer) {
        var sources = db.queryForList("SELECT DISTINCT s.source_id " + INVITED,UUID.class,viewer);
        if (sources.isEmpty()) return List.of();
        Set<UUID> identities = new LinkedHashSet<>(sources);
        identities.add(viewer);
        var names = activeNames(identities);
        if (!names.containsKey(viewer)) throw unavailable();
        // Recheck the grant after the identity lookup, including a revoke while auth was responding.
        return db.queryForList("SELECT s.id,s.source_id,s.expires_at " + INVITED + " ORDER BY s.expires_at,s.id",viewer)
                .stream().filter(row -> names.containsKey((UUID)row.get("source_id")))
                .map(row -> new Invitation((UUID)row.get("id"),instant(row,"expires_at"),names.get((UUID)row.get("source_id")))).toList();
    }

    public SharedLocation view(UUID id, UUID viewer) {
        var sources = db.queryForList("SELECT s.source_id " + INVITED + " AND s.id=?",UUID.class,viewer,id);
        if (sources.isEmpty()) throw unavailable();
        UUID source = sources.get(0);
        var names = activeNames(Set.of(viewer,source));
        if (!names.containsKey(viewer) || !names.containsKey(source)) throw unavailable();
        var rows = db.queryForList("""
                SELECT s.expires_at,s.latitude,s.longitude,s.measured_at,least(s.expires_at,s.measured_at+interval '30 seconds') AS valid_until,
                       s.measured_at>clock_timestamp()-interval '30 seconds' AS fresh
                """ + INVITED + " AND s.id=?",viewer,id);
        if (rows.isEmpty()) throw unavailable();
        var row = rows.get(0);
        Point point = Boolean.TRUE.equals(row.get("fresh")) ? new Point((Double)row.get("latitude"),(Double)row.get("longitude"),
                instant(row,"measured_at"),instant(row,"valid_until")) : null;
        return new SharedLocation(id,names.get(source),instant(row,"expires_at"),point);
    }

    private Map<UUID,String> activeNames(Collection<UUID> identities) {
        var ids = List.copyOf(identities);
        var result = new HashMap<UUID,String>();
        for (int start=0; start<ids.size(); start+=50) {
            var people = directory.getUsersBatch(ids.subList(start,Math.min(start+50,ids.size())));
            if (people == null) continue;
            for (var person : people) {
                UUID id = verifiedId(person);
                if (id != null) result.put(id,Objects.toString(person.get("full_name"),"Rider"));
            }
        }
        return result;
    }
    private static UUID verifiedId(Map<String,Object> person) {
        if (person == null || !Boolean.TRUE.equals(person.get("is_active")) || !Boolean.TRUE.equals(person.get("is_verified"))) return null;
        try { return UUID.fromString(Objects.toString(person.get("id"),"")); }
        catch (IllegalArgumentException ex) { return null; }
    }
    private static Instant instant(Map<String,Object> row, String field) { return ((Timestamp)row.get(field)).toInstant(); }
    private static ResponseStatusException unavailable() { return new ResponseStatusException(NOT_FOUND,"Sharing unavailable."); }

    @Scheduled(fixedDelay=30000, initialDelay=30000)
    public void purge() {
        db.update("""
                UPDATE rides_schema.family_share_sessions SET latitude=NULL,longitude=NULL,measured_at=NULL
                WHERE measured_at IS NOT NULL AND (ended_at IS NOT NULL OR expires_at<=clock_timestamp() OR measured_at<=clock_timestamp()-interval '30 seconds')
                """);
        // Keep coordinate-free request receipts briefly so delayed setup retries cannot reactivate a session.
        db.update("DELETE FROM rides_schema.family_share_sessions WHERE expires_at<clock_timestamp()-interval '24 hours'");
    }
}
