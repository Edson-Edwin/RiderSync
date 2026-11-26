package com.ridersync.auth.service;

import com.ridersync.auth.domain.User;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Atomic cleanup for the platform's shared PostgreSQL deployment. No network
 * calls or email sends occur inside this transaction; email uses the outbox. */
@Service
public class PlatformAccountDeletion {
    private final JdbcTemplate db;
    private final org.springframework.transaction.support.TransactionTemplate transactions;
    @org.springframework.beans.factory.annotation.Value("${account.deletion.required-tables:rides_schema.rides,rental_schema.bookings,events_schema.events,chat_schema.messages}")
    private String requiredTables;
    public PlatformAccountDeletion(JdbcTemplate db, org.springframework.transaction.PlatformTransactionManager manager) {
        this.db = db;
        this.transactions = new org.springframework.transaction.support.TransactionTemplate(manager);
    }

    public boolean completed(UUID id) {
        return Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM auth_schema.account_deletions WHERE user_id=?)", Boolean.class, id));
    }

    private boolean installed(String table) {
        return Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass(?) IS NOT NULL", Boolean.class, table));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void requireCompletedClubHandover(UUID id) {
        if (installed("rides_schema.clubs") && Boolean.TRUE.equals(db.queryForObject(
                "SELECT rides_schema.club_ownership_blocks_deletion(?)", Boolean.class, id))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Open Clubs and offer ownership of each club with other members. The new owner must accept before you can delete your account.");
        }
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void clean(User user) {
        clean(user,false);
    }

    private boolean clean(User user, boolean orphan) {
        for (String table : requiredTables.split(",")) {
            if (!table.isBlank() && !installed(table.trim())) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Account deletion is temporarily unavailable. All platform services must be ready before retrying.");
        }
        UUID id = user.getId();
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",Object.class,"account-deletion:"+id);
        if (completed(id)) return false;
        requireCompletedClubHandover(id);
        db.queryForObject("SELECT set_config('ridersync.account_cleanup',?,true)",String.class,id.toString());
        // Chat must discover owned rooms before their rides disappear.
        List<UUID> ownedRides=lockOwnedRides(id);
        // Some deployments install the ride schema before the auth schema and
        // therefore have no cross-schema foreign keys on family sharing.
        if (installed("rides_schema.family_share_sessions")) {
            db.update("DELETE FROM rides_schema.family_share_sessions WHERE source_id=?", id);
            db.update("DELETE FROM rides_schema.family_share_viewers WHERE viewer_id=?", id);
        }
        if (installed("rides_schema.ride_recap_voters"))
            db.update("DELETE FROM rides_schema.ride_recaps WHERE ride_id IN (SELECT ride_id FROM rides_schema.ride_recap_voters WHERE user_id=?)",id);
        if (installed("rides_schema.ride_arrivals")) db.update("DELETE FROM rides_schema.ride_arrivals WHERE user_id=?",id);
        // Rides can migrate before auth exists, leaving no cross-schema foreign key.
        if (Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='rides_schema'
                              AND table_name='ride_participants' AND column_name='invited_by')
                """, Boolean.class))) {
            db.update("UPDATE rides_schema.ride_participants SET invited_by=NULL WHERE invited_by=?", id);
        }
        if (installed("rides_schema.ride_moderation_removals"))
            db.update("DELETE FROM rides_schema.ride_moderation_removals WHERE user_id=?",id);
        if (installed("rides_schema.ride_location_grants")) db.update("DELETE FROM rides_schema.ride_location_grants WHERE user_id=?",id);
        if (installed("rides_schema.ride_bike_choices")) db.update("DELETE FROM rides_schema.ride_bike_choices WHERE user_id=?",id);
        if (installed("rides_schema.ride_drafts")) db.update("DELETE FROM rides_schema.ride_drafts WHERE owner_id=?", id);
        if (installed("rides_schema.ride_push_devices")) db.update("DELETE FROM rides_schema.ride_push_devices WHERE user_id=?", id);
        if (installed("rides_schema.ride_plan_receipts")) db.update("DELETE FROM rides_schema.ride_plan_receipts WHERE user_id=?", id);
        if (installed("rides_schema.ride_plan_updates")) db.update("UPDATE rides_schema.ride_plan_updates SET actor_id=NULL WHERE actor_id=?", id);
        if (installed("rides_schema.club_ride_series")) db.update("UPDATE rides_schema.club_ride_series SET created_by=NULL WHERE created_by=?", id);
        if (installed("rides_schema.clubs")) db.queryForObject("SELECT rides_schema.remove_club_account(?)", Object.class, id);
        if (installed("rides_schema.event_trip_plans")) db.update("DELETE FROM rides_schema.event_trip_plans WHERE user_id=?", id);
        if (installed("rides_schema.event_ride_groups")) {
            db.update("UPDATE rides_schema.event_ride_groups SET leader_approval=NULL,organizer_approval=NULL,revision=revision+1 WHERE leader_approval=?",id);
            db.update("UPDATE rides_schema.event_ride_groups SET organizer_approval=NULL,revision=revision+1 WHERE organizer_approval=?",id);
        }
        rentals(id,orphan);
        events(id,orphan);
        chat(id, ownedRides);
        eraseCoreRideData(id);
        db.update("DELETE FROM auth_schema.otp_tokens WHERE email=?", user.getEmail());
        db.update("DELETE FROM auth_schema.outbox_events WHERE topic IN ('otp.requested','password.reset.requested','security.login') AND payload::jsonb->>'email'=?", user.getEmail());
        db.update("INSERT INTO auth_schema.account_deletions(user_id,policy,ride_cleanup_version) VALUES(?,?,?) ON CONFLICT DO NOTHING", id,
                orphan ? "repair-legacy-retain-active-v1" : "cancel-unstarted-retain-history-v1",installed("rides_schema.rides")?1:0);
        return true;
    }

    private List<UUID> lockOwnedRides(UUID id) {
        return installed("rides_schema.rides") ? db.queryForList(
                "SELECT id FROM rides_schema.rides WHERE creator_id=? ORDER BY id FOR UPDATE",UUID.class,id) : List.of();
    }

    private static final List<String> CORE_MEMBER_TABLES=List.of("ride_location_snapshots","rider_statuses","ride_participants");

    private void eraseCoreRideData(UUID id) {
        if (installed("rides_schema.rides")) db.update("DELETE FROM rides_schema.rides WHERE creator_id=?",id);
        for(String table:CORE_MEMBER_TABLES) {
            if(installed("rides_schema."+table)) db.update("DELETE FROM rides_schema."+table+" WHERE user_id=?",id);
        }
        // Membership removal on an active ride intentionally preserves unresolved safety observations.
        // Account erasure keeps that count while removing the identifying key and observation timestamp.
        if(installed("rides_schema.roll_call_members"))
            db.update("UPDATE rides_schema.roll_call_members SET user_id=gen_random_uuid(),membership_active=false,last_observed_at=NULL WHERE user_id=?",id);
        if(installed("rides_schema.roll_call_history")) {
            db.update("UPDATE rides_schema.roll_call_history SET user_id=NULL,note=NULL WHERE user_id=?",id);
            db.update("UPDATE rides_schema.roll_call_history SET actor_id=NULL WHERE actor_id=?",id);
        }
        if(installed("rides_schema.ride_role_history")) {
            boolean nullable=Boolean.TRUE.equals(db.queryForObject("""
                    SELECT is_nullable='YES' FROM information_schema.columns
                    WHERE table_schema='rides_schema' AND table_name='ride_role_history' AND column_name='user_id'
                    """,Boolean.class));
            if(nullable) db.update("UPDATE rides_schema.ride_role_history SET user_id=NULL WHERE user_id=?",id);
            else db.update("DELETE FROM rides_schema.ride_role_history WHERE user_id=?",id);
            db.update("UPDATE rides_schema.ride_role_history SET actor_id=NULL WHERE actor_id=?",id);
        }
        if(installed("rides_schema.club_incidents"))
            db.update("UPDATE rides_schema.club_incidents SET subject_id=NULL WHERE subject_id=?",id);
        if(installed("rides_schema.club_role_audit")) {
            boolean hasNames=Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='rides_schema'
                             AND table_name='club_role_audit' AND column_name='actor_name')
                """,Boolean.class));
            db.update("UPDATE rides_schema.club_role_audit SET actor_id=NULL"+(hasNames?",actor_name=NULL":"")+" WHERE actor_id=?",id);
            db.update("UPDATE rides_schema.club_role_audit SET target_id=NULL"+(hasNames?",target_name=NULL":"")+" WHERE target_id=?",id);
        }
        if(installed("rides_schema.departure_follow_ups")) {
            db.update("DELETE FROM rides_schema.departure_follow_ups WHERE rider_id=?",id);
            db.update("UPDATE rides_schema.departure_follow_ups SET assignee_id=NULL WHERE assignee_id=?",id);
        }
    }

    private List<String> coreRideReferences() {
        var sources=new ArrayList<String>();
        if(installed("rides_schema.rides")) sources.add("SELECT creator_id AS user_id FROM rides_schema.rides");
        for(String table:CORE_MEMBER_TABLES)
            if(installed("rides_schema."+table)) sources.add("SELECT user_id FROM rides_schema."+table);
        return sources;
    }

    private void repairCompletedRideData() {
        if(!installed("rides_schema.rides")) return;
        var ids=db.queryForList("""
            SELECT user_id FROM auth_schema.account_deletions d WHERE ride_cleanup_version=0
            AND NOT EXISTS(SELECT FROM auth_schema.users u WHERE u.id=d.user_id)
            ORDER BY completed_at,user_id LIMIT 25
            """,UUID.class);
        for(UUID id:ids) transactions.executeWithoutResult(tx->{
            db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))",Object.class,"account-deletion:"+id);
            // Claim and cleanup commit together. A failure rolls back the version for retry.
            if(db.update("UPDATE auth_schema.account_deletions SET ride_cleanup_version=1 WHERE user_id=? AND ride_cleanup_version=0",id)==0)
                return;
            db.queryForObject("SELECT set_config('ridersync.account_cleanup',?,true)",String.class,id.toString());
            chat(id,lockOwnedRides(id));
            eraseCoreRideData(id);
        });
    }

    private void rentals(UUID id, boolean orphan) {
        if (!installed("rental_schema.bookings")) return;
        if (installed("rental_schema.handover_disputes")) {
            db.update("UPDATE rental_schema.handover_disputes SET assigned_reviewer=NULL WHERE assigned_reviewer=?", id);
        }
        var bookings = db.queryForList("SELECT b.id,b.status FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id WHERE b.renter_user_id=? OR l.owner_user_id=? ORDER BY b.id FOR UPDATE OF b", id, id);
        if (!orphan && bookings.stream().anyMatch(b -> "ACTIVE".equals(b.get("status")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Resolve active rental bookings before deleting this account.");
        }
        for (var booking : bookings) {
            if (orphan && "ACTIVE".equals(booking.get("status"))) review("Rental affected by a previously deleted account",booking.get("id").toString());
            if (!Set.of("PENDING", "CONFIRMED").contains(booking.get("status"))) continue;
            db.update("UPDATE rental_schema.bookings SET status='CANCELLED',updated_at=now() WHERE id=?", booking.get("id"));
            db.update("INSERT INTO rental_schema.outbox_events(id,aggregate_type,aggregate_id,event_type,payload) VALUES(?,'booking',?,'BOOKING_STATUS_CHANGED',json_build_object('bookingId',?::text,'newStatus','CANCELLED','reason','ACCOUNT_DELETED')::text)", UUID.randomUUID(), booking.get("id").toString(), booking.get("id").toString());
        }
        if (installed("rental_schema.handover_photos")) {
            db.update("DELETE FROM rental_schema.handover_photos WHERE uploader_id=? AND first_revision IS NULL", id);
        }
        // Retain only pseudonymous ownership IDs and booking/vehicle/price records
        // needed for history. Neither the agency nor its bikes remain bookable.
        db.update("UPDATE rental_schema.rental_listings SET status='INACTIVE',description=NULL,primary_image_url=NULL,updated_at=now() WHERE owner_user_id=?", id);
        // A walk-in or workshop note can identify a customer. Remove every revision.
        if (installed("rental_schema.fleet_pickup_schedules"))
            db.update("DELETE FROM rental_schema.fleet_pickup_schedules WHERE owner_user_id=?", id);
        if (installed("rental_schema.fleet_blocks")) {
            db.update("DELETE FROM rental_schema.fleet_blocks WHERE owner_user_id=?", id);
            db.update("DELETE FROM rental_schema.fleet_block_history WHERE owner_user_id=?", id);
        }
        // Rental migrations can roll out independently of auth. Each column group
        // is introduced atomically, so older schemas still support deletion.
        if (Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='rental_schema'
                               AND table_name='rental_listings' AND column_name='pickup_address')
                """, Boolean.class))) {
            db.update("""
                    UPDATE rental_schema.rental_listings SET pickup_address=NULL, pickup_contact=NULL,
                    pickup_instructions=NULL, rental_terms=NULL WHERE owner_user_id=?
                    """, id);
        }
        if (Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='rental_schema'
                              AND table_name='rental_listings' AND column_name='included_mileage')
                """, Boolean.class))) {
            db.update("UPDATE rental_schema.rental_listings SET included_mileage=NULL, fuel_policy=NULL, pickup_hours=NULL WHERE owner_user_id=?", id);
            db.update("""
                    UPDATE rental_schema.bookings b SET included_mileage=NULL, fuel_policy=NULL, pickup_hours=NULL
                    FROM rental_schema.rental_listings l WHERE l.id=b.listing_id AND l.owner_user_id=?
                    """, id);
        }
        if (installed("rental_schema.booking_status_history")) {
            db.update("UPDATE rental_schema.bookings SET renter_name=NULL WHERE renter_user_id=?", id);
            db.update("""
                    UPDATE rental_schema.bookings b SET agency_name=NULL, pickup_address=NULL,
                    pickup_instructions=NULL, pickup_contact=NULL, rental_terms=NULL
                    FROM rental_schema.rental_listings l WHERE l.id=b.listing_id AND l.owner_user_id=?
                    """, id);
        }
        if (installed("rental_schema.rental_listing_photos")) db.update("DELETE FROM rental_schema.rental_listing_photos WHERE listing_id IN (SELECT id FROM rental_schema.rental_listings WHERE owner_user_id=?)", id);
        if (installed("rental_schema.agencies")) db.update("UPDATE rental_schema.agencies SET name='Deleted agency',contact_info=NULL,address=NULL,location=NULL,license_number=NULL,license_validity=NULL,licensing_authority=NULL,verification_status='REJECTED',verification_note='Account deleted',deleted_at=now(),updated_at=now() WHERE owner_user_id=?", id);
        if (installed("rental_schema.rental_owners")) db.update("DELETE FROM rental_schema.rental_owners WHERE user_id=?", id);
    }

    private void events(UUID id, boolean orphan) {
        if (!installed("events_schema.events")) return;
        var events = db.queryForList("SELECT id,creator_id FROM events_schema.events WHERE creator_id=? OR id IN (SELECT event_id FROM events_schema.event_attendees WHERE user_id=?) ORDER BY id FOR UPDATE", id, id);
        if (installed("events_schema.event_tickets") && Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM events_schema.event_tickets t JOIN events_schema.events e ON e.id=t.event_id WHERE (t.user_id=? OR e.creator_id=?) AND t.price_paid>0 AND t.status NOT IN ('REFUNDED','CANCELLED'))", Boolean.class, id, id))) {
            if (!orphan) throw new ResponseStatusException(HttpStatus.CONFLICT, "Resolve paid event tickets before deleting this account.");
            review("Paid tickets affected by a previously deleted account",id.toString());
        }
        for (var event : events) {
            Object eventId = event.get("id");
            if (id.equals(event.get("creator_id"))) {
                db.update("UPDATE events_schema.events SET status='DELETED',visibility='PRIVATE',title='Deleted event',description=NULL,cover_image_url=NULL,version=version+1,updated_at=now() WHERE id=?", eventId);
            }
            db.update("DELETE FROM events_schema.event_attendees WHERE event_id=? AND user_id=?", eventId, id);
            // Archived events keep their final version. A legacy event with a missing
            // organizer will be archived by that organizer's own reconciliation.
            int available = db.update("""
                    UPDATE events_schema.events e
                    SET attendee_count=(SELECT count(*) FROM events_schema.event_attendees a
                                        WHERE a.event_id=e.id AND a.status='GOING'),
                        version=version+1,updated_at=now()
                    WHERE e.id=? AND e.status<>'DELETED'
                      AND EXISTS(SELECT 1 FROM auth_schema.users u WHERE u.id=e.creator_id)
                    """,eventId);
            if (available == 0) continue;
            var promoted = db.queryForList("UPDATE events_schema.event_attendees a SET status='GOING',updated_at=now() WHERE a.event_id=? AND a.user_id=(SELECT w.user_id FROM events_schema.event_attendees w JOIN events_schema.events e ON e.id=w.event_id WHERE w.event_id=? AND w.status='WAITLISTED' AND e.capacity IS NOT NULL AND e.attendee_count<e.capacity AND NOT e.is_paid AND e.status='PUBLISHED' AND e.start_at>clock_timestamp() ORDER BY w.created_at,w.user_id LIMIT 1) RETURNING a.user_id", eventId, eventId);
            if (!promoted.isEmpty()) {
                db.update("UPDATE events_schema.events SET attendee_count=attendee_count+1 WHERE id=?", eventId);
                db.update("INSERT INTO events_schema.event_outbox(aggregate_type,aggregate_id,event_type,payload) VALUES('event',?,'WAITLIST_PROMOTED',jsonb_build_object('event_id',?::text,'user_id',?::text))", eventId, eventId.toString(), promoted.get(0).get("user_id").toString());
            }
        }
        if (installed("events_schema.event_staff")) {
            db.update("DELETE FROM events_schema.event_staff WHERE user_id=? OR event_id IN (SELECT id FROM events_schema.events WHERE creator_id=?)", id, id);
        }
        if (installed("events_schema.event_admission_attempt")) {
            db.update("UPDATE events_schema.event_attendees SET admitted_by=NULL WHERE admitted_by=?", id);
        }
        if (installed("events_schema.event_bookmarks")) db.update("DELETE FROM events_schema.event_bookmarks WHERE user_id=?", id);
        if (installed("events_schema.event_tickets")) db.update("DELETE FROM events_schema.event_tickets WHERE user_id=? AND price_paid=0", id);
    }

    private void review(String subject,String reference) {
        db.update("INSERT INTO auth_schema.support_cases(id,category,subject,reference,description) SELECT ?,'DISPUTE',?,?, 'An account was deleted before platform cleanup was available. Retained active rental or paid ticket records require administrator review.' WHERE NOT EXISTS(SELECT 1 FROM auth_schema.support_cases WHERE category='DISPUTE' AND subject=? AND reference=?)",UUID.randomUUID(),subject,reference,subject,reference);
    }

    /** Bounded, restart-safe repair of records left by the old deletion path. */
    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 600000, initialDelay = 60000)
    public void reconcileOrphans() {
        // Never infer that a remote service's data is orphaned from an incomplete
        // local schema during rollout or an unsupported database topology.
        for (String table : requiredTables.split(",")) if (!table.isBlank() && !installed(table.trim())) return;
        if (installed("chat_schema.messages") && installed("rides_schema.rides")) {
            // Older ride cascades removed the creator before chat could identify
            // their rooms. Insert guards now prevent new messages in these rooms.
            var rooms=db.queryForList("SELECT DISTINCT m.ride_id FROM chat_schema.messages m WHERE m.ride_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND NOT EXISTS(SELECT 1 FROM rides_schema.rides r WHERE r.id::text=m.ride_id) ORDER BY m.ride_id LIMIT 25",String.class);
            for (String room : rooms) transactions.executeWithoutResult(tx -> {
                db.update("DELETE FROM chat_schema.messages WHERE ride_id=?",room);
                if (installed("chat_schema.cleared_chats")) db.update("DELETE FROM chat_schema.cleared_chats WHERE ride_id=?",room);
            });
        }
        List<String> sources=coreRideReferences();
        // Receipts written by older versions can coexist with core ride rows left by missing FKs.
        repairCompletedRideData();
        if (installed("rides_schema.ride_recap_voters")) sources.add("SELECT user_id FROM rides_schema.ride_recap_voters");
        if (installed("rides_schema.ride_arrivals")) sources.add("SELECT user_id FROM rides_schema.ride_arrivals");
        if (installed("rides_schema.ride_moderation_removals"))
            sources.add("SELECT user_id FROM rides_schema.ride_moderation_removals");
        if (installed("rides_schema.ride_location_grants")) sources.add("SELECT user_id FROM rides_schema.ride_location_grants");
        if (installed("rides_schema.ride_bike_choices")) sources.add("SELECT user_id FROM rides_schema.ride_bike_choices");
        if (installed("rides_schema.ride_drafts")) sources.add("SELECT owner_id AS user_id FROM rides_schema.ride_drafts");
        if (installed("rental_schema.agencies")) sources.add("SELECT owner_user_id AS user_id FROM rental_schema.agencies WHERE deleted_at IS NULL");
        if (installed("rental_schema.fleet_pickup_schedules"))
            sources.add("SELECT owner_user_id AS user_id FROM rental_schema.fleet_pickup_schedules");
        if (installed("rental_schema.rental_listings")) sources.add("SELECT owner_user_id AS user_id FROM rental_schema.rental_listings WHERE status='ACTIVE'");
        if (installed("rental_schema.bookings")) sources.add("SELECT renter_user_id AS user_id FROM rental_schema.bookings WHERE status IN ('PENDING','CONFIRMED','ACTIVE')");
        if (installed("rental_schema.rental_owners")) sources.add("SELECT user_id FROM rental_schema.rental_owners");
        if (installed("events_schema.events")) sources.add("SELECT creator_id AS user_id FROM events_schema.events WHERE status!='DELETED'");
        if (installed("events_schema.event_attendees")) sources.add("SELECT user_id FROM events_schema.event_attendees");
        if (installed("events_schema.event_staff")) sources.add("SELECT user_id FROM events_schema.event_staff");
        if (installed("events_schema.event_admission_attempt")) sources.add("SELECT admitted_by AS user_id FROM events_schema.event_attendees WHERE admitted_by IS NOT NULL");
        if (installed("events_schema.event_bookmarks")) sources.add("SELECT user_id FROM events_schema.event_bookmarks");
        if (installed("events_schema.event_tickets")) sources.add("SELECT user_id FROM events_schema.event_tickets");
        if (installed("chat_schema.messages")) sources.add("SELECT CASE WHEN sender_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN sender_id::uuid END AS user_id FROM chat_schema.messages");
        if (installed("rides_schema.clubs")) sources.add("SELECT owner_id AS user_id FROM rides_schema.clubs");
        if (installed("rides_schema.club_members")) sources.add("SELECT user_id FROM rides_schema.club_members");
        if (installed("rides_schema.club_ride_series")) sources.add("SELECT created_by AS user_id FROM rides_schema.club_ride_series");
        if (sources.isEmpty()) return;
        var ids=db.queryForList("SELECT DISTINCT refs.user_id FROM ("+String.join(" UNION ALL ",sources)+") refs WHERE refs.user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM auth_schema.users u WHERE u.id=refs.user_id) AND NOT EXISTS(SELECT 1 FROM auth_schema.account_deletions d WHERE d.user_id=refs.user_id) ORDER BY refs.user_id LIMIT 25",UUID.class);
        for (UUID id : ids) {
            try {
                transactions.executeWithoutResult(tx -> {
                    // A receipt and all component repairs commit together. Existing
                    // financial records remain, with one administrator review case.
                    if (Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM auth_schema.users WHERE id=?)",Boolean.class,id))) return;
                    if (clean(User.builder().id(id).email("").build(),true))
                        db.update("INSERT INTO auth_schema.audit_log(id,action,target_id,detail) VALUES(?,'ACCOUNT_DATA_RECONCILED',?,'Legacy orphan data archived; retained financial records flagged for review')",UUID.randomUUID(),id.toString());
                });
            } catch (RuntimeException failure) {
                org.slf4j.LoggerFactory.getLogger(PlatformAccountDeletion.class).warn("Account cleanup repair deferred for {} ({})",id,failure.getClass().getSimpleName());
            }
        }
    }

    private void chat(UUID id, List<UUID> ownedRides) {
        if (!installed("chat_schema.messages")) return;
        // Remove reply previews and mentions before redacting their source.
        db.update("UPDATE chat_schema.messages SET metadata=metadata-'reply'-'reply_to' WHERE metadata->>'reply_to' IN (SELECT id FROM chat_schema.messages WHERE sender_id=?)", id.toString());
        db.update("UPDATE chat_schema.messages SET metadata=jsonb_set(metadata,'{mentions}',(metadata->'mentions')-?,false) WHERE jsonb_typeof(metadata->'mentions')='array' AND jsonb_exists(metadata->'mentions',?)", id.toString(), id.toString());
        db.update("UPDATE chat_schema.messages SET sender_id='deleted-account',sender_name='Deleted rider',content='[Message removed]',metadata='{}',idempotency_key=NULL,pinned=false WHERE sender_id=?", id.toString());
        for (UUID ride : ownedRides) {
            db.update("DELETE FROM chat_schema.messages WHERE ride_id=?", ride.toString());
            if (installed("chat_schema.cleared_chats")) db.update("DELETE FROM chat_schema.cleared_chats WHERE ride_id=?",ride.toString());
        }
        for (String table : List.of("reactions", "message_recipients", "cleared_chats")) {
            if (installed("chat_schema." + table)) db.update("DELETE FROM chat_schema." + table + " WHERE user_id=?", id.toString());
        }
    }
}
