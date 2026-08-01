package com.ridersync.rides.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RideDraftService {
    private static final ObjectMapper JSON = new ObjectMapper();
    private final JdbcTemplate db;

    public RideDraftService(JdbcTemplate db) { this.db = db; }

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Draft(long revision, JsonNode draft, Instant updatedAt) {}

    public Draft get(UUID owner) {
        requireOwner(owner);
        return db.query("SELECT revision,draft::text,updated_at FROM rides_schema.ride_drafts WHERE owner_id=?", (rs, n) -> {
            String json = rs.getString(2);
            try {
                return new Draft(rs.getLong(1), json == null ? null : JSON.readTree(json), rs.getTimestamp(3).toInstant());
            } catch (JsonProcessingException invalidStoredJson) {
                throw new IllegalStateException("Unreadable saved draft", invalidStoredJson);
            }
        }, owner).stream().findFirst().orElse(new Draft(0,null,null));
    }

    @Transactional
    public Draft save(UUID owner, Long expected, JsonNode draft) {
        return change(owner, expected, RideDraftFields.encode(draft));
    }

    @Transactional
    public Draft discard(UUID owner, Long expected) {
        return change(owner, expected, null);
    }

    private Draft change(UUID owner, Long expected, String json) {
        requireRevision(expected);
        lockOwner(owner);
        // Under the owner lock, zero is only valid for a never-written row.
        int changed = expected == 0
            ? db.update("""
                    INSERT INTO rides_schema.ride_drafts(owner_id,revision,draft) VALUES (?,1,?::jsonb)
                    ON CONFLICT(owner_id) DO NOTHING
                    """, owner,json)
            : db.update("""
                    UPDATE rides_schema.ride_drafts SET revision=revision+1,draft=?::jsonb,updated_at=clock_timestamp()
                    WHERE owner_id=? AND revision=?
                    """,json,owner,expected);
        if (changed != 1) throw conflict();
        return get(owner);
    }

    /** Runs inside each short create transaction, including the recheck after routing. */
    UUID checkPublication(UUID owner, long revision, UUID key) {
        lockOwner(owner);
        var receipts = db.query("SELECT draft_revision,ride_id FROM rides_schema.ride_draft_publications WHERE owner_id=? AND request_id=?",
                (rs, row) -> {
                    if (rs.getLong(1) != revision) throw conflict();
                    return rs.getObject(2, UUID.class);
                }, owner,key);
        if (!receipts.isEmpty()) return receipts.get(0);
        var pendingCover = db.queryForList("""
                SELECT COALESCE(draft->>'cover_upload_pending','false') = 'true' FROM rides_schema.ride_drafts
                WHERE owner_id=? AND revision=? AND draft IS NOT NULL
                """,Boolean.class,owner,revision);
        if (pendingCover.isEmpty()) throw conflict();
        if (pendingCover.get(0)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Finish or remove the interrupted cover upload before publishing.");
        }
        return null;
    }

    void finishPublication(UUID owner, long revision, UUID key, UUID rideId) {
        int changed = db.update("""
                UPDATE rides_schema.ride_drafts SET revision=revision+1,draft=NULL,updated_at=clock_timestamp()
                WHERE owner_id=? AND revision=? AND draft IS NOT NULL
                """,owner,revision);
        if (changed != 1) throw conflict();
        db.update("INSERT INTO rides_schema.ride_draft_publications(owner_id,request_id,draft_revision,ride_id) VALUES(?,?,?,?)",
                owner,key,revision,rideId);
    }

    private void lockOwner(UUID owner) {
        requireOwner(owner);
        // Serialize the first insert, subsequent saves, and account deletion.
        // Account deletion uses this same transaction-scoped lock before cleanup.
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",Object.class,"account-deletion:" + owner);
        if (Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('auth_schema.users') IS NOT NULL",Boolean.class)) &&
                !Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM auth_schema.users WHERE id=? AND is_active)",
                        Boolean.class,owner))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to use ride drafts.");
        }
    }
    private static void requireOwner(UUID owner) {
        if (owner == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to use ride drafts.");
    }
    private static void requireRevision(Long revision) {
        if (revision == null || revision < 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A nonnegative draft revision is required.");
    }
    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "Your draft changed. Reload it before continuing.");
    }
}
