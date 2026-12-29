package com.ridersync.auth.service;

import com.ridersync.auth.domain.User;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

/** Coordinates the owners' erasure contracts in the shared PostgreSQL transaction. */
@Service
public class PlatformAccountDeletion {
    private static final Logger log = LoggerFactory.getLogger(PlatformAccountDeletion.class);
    private final JdbcTemplate db;
    private final TransactionTemplate transactions;
    private final Optional<LiveAccountErasure> live;

    @Value("${account.deletion.required-tables:rides_schema.rides,rental_schema.bookings,events_schema.events,chat_schema.messages}")
    private String requiredTables;

    private enum Owner {
        RIDES("rides_schema.rides", "rides_schema.lock_erasure_rooms_v1(uuid)"),
        RENTALS("rental_schema.bookings", "rental_schema.erase_account_v1(uuid,boolean)"),
        EVENTS("events_schema.events", "events_schema.erase_account_v1(uuid,boolean)"),
        CHAT("chat_schema.messages", "chat_schema.erase_account_v1(uuid,uuid[])");

        final String legacyTable;
        final String contract;
        Owner(String legacyTable, String contract) {
            this.legacyTable = legacyTable;
            this.contract = contract;
        }
    }

    public PlatformAccountDeletion(JdbcTemplate db, PlatformTransactionManager manager, Optional<LiveAccountErasure> live) {
        this.live = live;
        this.db = db;
        this.transactions = new TransactionTemplate(manager);
    }

    public boolean completed(UUID id) {
        return Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT FROM auth_schema.account_deletions WHERE user_id=?)", Boolean.class, id));
    }

    private Set<Owner> readyOwners() {
        Set<String> required = new HashSet<>();
        for (String table : requiredTables.split(",")) {
            if (!table.isBlank()) required.add(table.trim());
        }
        var owners = EnumSet.noneOf(Owner.class);
        for (Owner owner : Owner.values()) {
            boolean mandatory = required.remove(owner.legacyTable);
            boolean available = Boolean.TRUE.equals(db.queryForObject(
                    "SELECT to_regprocedure(?) IS NOT NULL", Boolean.class, owner.contract));
            if (available) owners.add(owner);
            else if (mandatory || tableExists(owner.legacyTable)) throw unavailable();
        }
        if (owners.contains(Owner.RIDES) && !Boolean.TRUE.equals(
                db.queryForObject("SELECT rides_schema.erasure_ready_v1()", Boolean.class))) throw unavailable();
        if (live.isPresent() && (!owners.contains(Owner.RIDES) || !live.get().ready())) throw unavailable();
        // Preserve extra readiness checks configured on older deployments.
        for (String table : required) if (!tableExists(table)) throw unavailable();
        return owners;
    }

    private boolean tableExists(String table) {
        return Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass(?) IS NOT NULL", Boolean.class, table));
    }

    static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                "Account deletion is temporarily unavailable. All platform services must be ready before retrying.");
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void clean(User user) {
        clean(user, false, readyOwners());
    }

    private boolean clean(User user, boolean repair, Set<Owner> owners) {
        UUID id = user.getId();
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", Object.class, "account-deletion:" + id);
        if (completed(id)) return false;
        db.queryForObject("SELECT set_config('ridersync.account_cleanup',?,true)", String.class, id.toString());

        var rooms = live.map(authority -> authority.lock(id)).orElseGet(List::of);
        if (owners.contains(Owner.CHAT)) {
            if (owners.contains(Owner.RIDES)) {
                // Fences chat inserts into a departing organizer's rooms until the ride cascade commits.
                db.queryForObject("""
                        SELECT chat_schema.erase_account_v1(?, ARRAY(SELECT rides_schema.lock_erasure_rooms_v1(?)))
                        """, Object.class, id, id);
            } else {
                db.queryForObject("SELECT chat_schema.erase_account_v1(?, ARRAY[]::uuid[])", Object.class, id);
            }
        }
        if (owners.contains(Owner.RENTALS)) {
            var active = db.queryForList("SELECT * FROM rental_schema.erase_account_v1(?,?)", UUID.class, id, repair);
            if (!repair && !active.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Resolve active rental bookings before deleting this account.");
            for (UUID booking : active) review("Rental affected by a previously deleted account", booking);
        }
        if (owners.contains(Owner.EVENTS)) {
            var paid = db.queryForList("SELECT * FROM events_schema.erase_account_v1(?,?)", UUID.class, id, repair);
            if (!repair && !paid.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Resolve paid event tickets before deleting this account.");
            for (UUID account : paid) review("Paid tickets affected by a previously deleted account", account);
        }
        db.update("DELETE FROM auth_schema.otp_tokens WHERE email=?", user.getEmail());
        db.update("""
                DELETE FROM auth_schema.outbox_events WHERE topic IN ('otp.requested','password.reset.requested','security.login')
                AND payload::jsonb->>'email'=?
                """, user.getEmail());
        // Financial and other deletion preconditions have all succeeded.
        // Never acknowledge deletion if the live state could not be fenced.
        live.ifPresent(authority -> authority.erase(rooms));
        db.update("INSERT INTO auth_schema.account_deletions(user_id,policy) VALUES(?,?) ON CONFLICT DO NOTHING", id,
                repair ? "repair-legacy-retain-active-v1" : "cancel-unstarted-retain-history-v1");
        return true;
    }

    private void review(String subject, UUID reference) {
        db.update("""
                INSERT INTO auth_schema.support_cases(id,category,subject,reference,description)
                SELECT ?,'DISPUTE',?,?, 'An account was deleted before platform cleanup was available. Retained active rental or paid ticket records require administrator review.'
                WHERE NOT EXISTS(SELECT FROM auth_schema.support_cases WHERE category='DISPUTE' AND subject=? AND reference=?)
                """, UUID.randomUUID(), subject, reference.toString(), subject, reference.toString());
    }

    /** Bounded, restart-safe repair of records left by the old deletion path. */
    @Scheduled(fixedDelay = 600000, initialDelay = 60000)
    public void reconcileOrphans() {
        Set<Owner> owners;
        try {
            owners = readyOwners();
        } catch (ResponseStatusException unavailable) {
            return;
        }
        if (owners.contains(Owner.CHAT) && owners.contains(Owner.RIDES)) {
            var rooms = db.queryForList("""
                    SELECT c.room_id FROM chat_schema.erasure_rooms_v1 c
                    WHERE NOT EXISTS(SELECT FROM rides_schema.erasure_rooms_v1 r WHERE r.room_id=c.room_id)
                    ORDER BY c.room_id LIMIT 25
                    """, String.class);
            for (String room : rooms) transactions.executeWithoutResult(tx -> db.queryForList(
                    "SELECT chat_schema.erase_room_v1(?) WHERE NOT EXISTS(SELECT FROM rides_schema.erasure_rooms_v1 WHERE room_id=?)",
                    Object.class, room, room));
        }
        var sources = new ArrayList<String>();
        if (owners.contains(Owner.RENTALS)) sources.add("SELECT user_id FROM rental_schema.erasure_accounts_v1");
        if (owners.contains(Owner.EVENTS)) sources.add("SELECT user_id FROM events_schema.erasure_accounts_v1");
        if (owners.contains(Owner.CHAT)) sources.add("SELECT user_id FROM chat_schema.erasure_accounts_v1");
        if (sources.isEmpty()) return;
        var ids = db.queryForList("SELECT DISTINCT refs.user_id FROM (" + String.join(" UNION ALL ", sources) + """
                ) refs WHERE refs.user_id IS NOT NULL
                AND NOT EXISTS(SELECT FROM auth_schema.users u WHERE u.id=refs.user_id)
                AND NOT EXISTS(SELECT FROM auth_schema.account_deletions d WHERE d.user_id=refs.user_id)
                ORDER BY refs.user_id LIMIT 25
                """, UUID.class);
        for (UUID id : ids) {
            try {
                transactions.executeWithoutResult(tx -> {
                    if (Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT FROM auth_schema.users WHERE id=?)", Boolean.class, id))) return;
                    if (clean(User.builder().id(id).email("").build(), true, owners))
                        db.update("""
                                INSERT INTO auth_schema.audit_log(id,action,target_id,detail)
                                VALUES(?,'ACCOUNT_DATA_RECONCILED',?,'Legacy orphan data archived; retained financial records flagged for review')
                                """, UUID.randomUUID(), id.toString());
                });
            } catch (RuntimeException failure) {
                log.warn("Account cleanup repair deferred for {} ({})", id, failure.getClass().getSimpleName());
            }
        }
    }
}
