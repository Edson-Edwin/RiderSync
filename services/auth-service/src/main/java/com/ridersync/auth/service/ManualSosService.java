package com.ridersync.auth.service;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ManualSosService {
    public record Recipient(UUID id, UUID contactId, String name, String phoneNumber, String status, String ackPath, String composerOutcome) {}
    public record Incident(UUID id, String status, Instant expiresAt, List<Recipient> recipients) {}
    private record Contact(UUID id, String name, String phone) {}
    private static final Pattern TOKEN = Pattern.compile("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.[A-Za-z0-9_-]{43}");

    private final JdbcTemplate db;
    private final SecretKeySpec signingKey;

    public ManualSosService(JdbcTemplate db, @Value("${SOS_SIGNING_KEY:${jwt.secret}}") String key) {
        this.db = db;
        byte[] secret = key.getBytes(StandardCharsets.UTF_8);
        if (secret.length < 32) throw new IllegalArgumentException("SOS signing key must be at least 32 bytes.");
        this.signingKey = new SecretKeySpec(secret, "HmacSHA256");
    }

    @Transactional
    public Incident create(UUID user, UUID requestId, List<UUID> contactIds) {
        if (requestId == null || contactIds == null || contactIds.isEmpty() || contactIds.size() > 50
                || contactIds.stream().anyMatch(Objects::isNull) || new HashSet<>(contactIds).size() != contactIds.size()) {
            throw error(HttpStatus.BAD_REQUEST, "Choose 1 to 50 distinct saved contacts and supply a request ID.");
        }
        // One user lock serializes a double-tap and simultaneous sends from different devices.
        if (db.queryForList("SELECT id FROM auth_schema.users WHERE id=? FOR UPDATE", UUID.class, user).isEmpty()) {
            throw error(HttpStatus.NOT_FOUND, "Account unavailable.");
        }
        var previous = db.queryForList("SELECT id FROM auth_schema.sos_incidents WHERE user_id=? AND request_id=? FOR UPDATE",
                UUID.class, user, requestId);
        if (!previous.isEmpty()) {
            Incident prior = incident(previous.get(0));
            if (!new HashSet<>(contactIds).equals(new HashSet<>(prior.recipients().stream().map(Recipient::contactId).toList()))) {
                throw error(HttpStatus.CONFLICT, "This request was already created with different contacts.");
            }
            return prior;
        }
        if (Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM auth_schema.sos_incidents
                WHERE user_id=? AND status='OPEN' AND expires_at>clock_timestamp())
                """, Boolean.class, user))) {
            throw error(HttpStatus.CONFLICT, "An SOS request is already open. Reopen it to check or retry.");
        }
        var contacts = new NamedParameterJdbcTemplate(db).query("""
                SELECT id, name, phone_number FROM auth_schema.emergency_contacts
                WHERE user_id=:user AND id IN (:contacts) ORDER BY id FOR SHARE
                """, Map.of("user", user, "contacts", contactIds), (rs, row) ->
                new Contact(rs.getObject("id", UUID.class), rs.getString("name"), PhoneNumbers.required(rs.getString("phone_number"))));
        if (contacts.size() != contactIds.size() || contacts.stream().map(Contact::phone).distinct().count() != contacts.size()) {
            throw error(HttpStatus.BAD_REQUEST, "Choose your own saved contacts with distinct phone numbers.");
        }
        UUID id = db.queryForObject("INSERT INTO auth_schema.sos_incidents(user_id,request_id) VALUES(?,?) RETURNING id",
                UUID.class, user, requestId);
        for (Contact contact : contacts) {
            db.update("INSERT INTO auth_schema.sos_recipients(incident_id,contact_id,name,phone_number) VALUES(?,?,?,?)",
                    id, contact.id(), contact.name(), contact.phone());
        }
        return incident(id);
    }

    @Transactional
    public Incident latest(UUID user) {
        var ids = db.queryForList("""
                SELECT id FROM auth_schema.sos_incidents WHERE user_id=?
                ORDER BY created_at DESC,id DESC LIMIT 1 FOR SHARE
                """, UUID.class, user);
        return ids.isEmpty() ? null : incident(ids.get(0));
    }

    @Transactional
    public Incident close(UUID user, UUID id, String status) {
        if (!"CANCELLED".equals(status) && !"RESOLVED".equals(status)) {
            throw error(HttpStatus.BAD_REQUEST, "Choose CANCELLED or RESOLVED.");
        }
        lockOwned(user, id);
        int changed = db.update("""
                UPDATE auth_schema.sos_incidents SET status=? WHERE id=? AND
                (status=? OR (status='OPEN' AND expires_at>clock_timestamp()))
                """, status, id, status);
        if (changed != 1) throw error(HttpStatus.CONFLICT, "This SOS request has already ended.");
        return incident(id);
    }

    @Transactional
    public Incident attempt(UUID user, UUID id, UUID receipt, String status, String composerOutcome) {
        if (!"COMPOSER_OPENED".equals(status) && !"COMPOSER_FAILED".equals(status)) {
            throw error(HttpStatus.BAD_REQUEST, "Record whether the text composer opened or failed.");
        }
        if (composerOutcome != null && (!"COMPOSER_OPENED".equals(status)
                || !List.of("SUBMITTED", "CANCELLED", "FAILED").contains(composerOutcome))) {
            throw error(HttpStatus.BAD_REQUEST, "Choose a valid result from the SMS composer.");
        }
        lockOwned(user, id);
        if (!"OPEN".equals(effectiveStatus(id))) throw error(HttpStatus.CONFLICT, "This SOS request has already ended.");
        int changed = db.update("""
                UPDATE auth_schema.sos_recipients SET status=CASE WHEN status='ACKNOWLEDGED' THEN status ELSE ? END,
                composer_outcome=CASE WHEN status='ACKNOWLEDGED' THEN composer_outcome ELSE ? END
                WHERE incident_id=? AND id=?
                """, status, composerOutcome, id, receipt);
        if (changed != 1) throw error(HttpStatus.NOT_FOUND, "Recipient unavailable.");
        return incident(id);
    }

    private void lockOwned(UUID user, UUID id) {
        if (db.queryForList("SELECT id FROM auth_schema.sos_incidents WHERE user_id=? AND id=? FOR UPDATE",
                UUID.class, user, id).isEmpty()) throw error(HttpStatus.NOT_FOUND, "SOS request unavailable.");
    }

    // Verify the capability before loading its record. The token is carried in a URL
    // fragment and submitted in the request body. No token is written to the database.
    @Transactional
    public boolean acknowledge(String token) {
        if (token == null || !TOKEN.matcher(token).matches()) return false;
        UUID receipt = UUID.fromString(token.substring(0, 36));
        if (!MessageDigest.isEqual(token.getBytes(StandardCharsets.US_ASCII), token(receipt).getBytes(StandardCharsets.US_ASCII))) {
            return false;
        }
        var incidentIds = db.queryForList("""
                SELECT i.id FROM auth_schema.sos_incidents i JOIN auth_schema.sos_recipients r ON r.incident_id=i.id
                WHERE r.id=? FOR UPDATE OF i
                """, UUID.class, receipt);
        if (incidentIds.isEmpty() || !"OPEN".equals(effectiveStatus(incidentIds.get(0)))) return false;
        db.update("UPDATE auth_schema.sos_recipients SET status='ACKNOWLEDGED' WHERE id=?", receipt);
        return true;
    }

    private String token(UUID receipt) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(signingKey);
            byte[] digest = mac.doFinal(("ridersync/sos/ack/v1:" + receipt).getBytes(StandardCharsets.US_ASCII));
            return receipt + "." + Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("SOS acknowledgment signing unavailable.", ex);
        }
    }

    private String effectiveStatus(UUID id) {
        return db.queryForObject("""
                SELECT CASE WHEN status='OPEN' AND expires_at<=clock_timestamp() THEN 'EXPIRED' ELSE status END
                FROM auth_schema.sos_incidents WHERE id=?
                """, String.class, id);
    }

    private Incident incident(UUID id) {
        String status = effectiveStatus(id);
        Instant expiry = db.queryForObject("SELECT expires_at FROM auth_schema.sos_incidents WHERE id=?",
                (rs, row) -> rs.getTimestamp(1).toInstant(), id);
        var recipients = db.query("""
                SELECT id,contact_id,name,phone_number,status,composer_outcome FROM auth_schema.sos_recipients
                WHERE incident_id=? ORDER BY name,contact_id
                """, (rs, row) -> {
            UUID receipt = rs.getObject("id", UUID.class);
            String path = "OPEN".equals(status) ? "/sos/respond#" + token(receipt) : null;
            return new Recipient(receipt, rs.getObject("contact_id", UUID.class), rs.getString("name"),
                    rs.getString("phone_number"), rs.getString("status"), path, rs.getString("composer_outcome"));
        }, id);
        return new Incident(id, status, expiry, recipients);
    }

    @Scheduled(fixedDelay = 3600000, initialDelay = 3600000)
    public void purge() {
        db.update("DELETE FROM auth_schema.sos_incidents WHERE expires_at < clock_timestamp() - interval '24 hours'");
    }

    private static ResponseStatusException error(HttpStatus status, String reason) {
        return new ResponseStatusException(status, reason);
    }
}
