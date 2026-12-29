package com.ridersync.auth;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.repository.UserRepository;
import com.ridersync.auth.service.UserService;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PlatformAccountDeletionIntegrationTest extends AbstractIntegrationTest {
    @Autowired JdbcTemplate db;
    @Autowired UserRepository users;
    @Autowired UserService service;
    @Autowired PlatformTransactionManager transactions;
    @Autowired com.ridersync.auth.service.PlatformAccountDeletion deletion;

    @BeforeAll void sharedSchemas() throws java.io.IOException {
        // The cleanup uses ordinary relational fields. Spatial behavior is tested
        // in the rental/ride suites using their real PostGIS migrations.
        db.execute("""
          CREATE SCHEMA IF NOT EXISTS rental_schema;
          CREATE TABLE rental_schema.agencies(id uuid PRIMARY KEY,owner_user_id uuid,name text,contact_info text,address text,location text,license_validity date,license_number text,licensing_authority text,verification_status text,verification_note text,deleted_at timestamptz,updated_at timestamptz);
          CREATE TABLE rental_schema.rental_listings(id uuid PRIMARY KEY,owner_user_id uuid,status text,description text,primary_image_url text,updated_at timestamptz,pickup_address text,pickup_contact text,pickup_instructions text,rental_terms text);
          CREATE TABLE rental_schema.bookings(id uuid PRIMARY KEY,listing_id uuid REFERENCES rental_schema.rental_listings(id),renter_user_id uuid,status text,total_amount numeric,updated_at timestamptz,renter_name text,agency_name text,pickup_address text,pickup_contact text,pickup_instructions text,rental_terms text);
          CREATE TABLE rental_schema.booking_status_history(id bigint PRIMARY KEY);
          CREATE TABLE rental_schema.rental_listing_photos(id uuid,listing_id uuid);
          CREATE TABLE rental_schema.rental_owners(user_id uuid,business_name text);
          CREATE TABLE rental_schema.outbox_events(id uuid,aggregate_type text,aggregate_id text,event_type text,payload text);
          CREATE SCHEMA IF NOT EXISTS events_schema;
          CREATE TABLE events_schema.events(id uuid PRIMARY KEY,creator_id uuid,status text,visibility text,title text,description text,cover_image_url text,capacity int,attendee_count int,version bigint DEFAULT 1,is_paid boolean DEFAULT false,updated_at timestamptz);
          CREATE TABLE events_schema.event_attendees(event_id uuid,user_id uuid,status text,created_at timestamptz DEFAULT now(),updated_at timestamptz,PRIMARY KEY(event_id,user_id));
          CREATE TABLE events_schema.event_bookmarks(event_id uuid,user_id uuid);
          CREATE TABLE events_schema.event_tickets(event_id uuid,user_id uuid,price_paid numeric,status text);
          CREATE TABLE events_schema.event_outbox(aggregate_type text,aggregate_id uuid,event_type text,payload jsonb);
          CREATE SCHEMA IF NOT EXISTS chat_schema;
          CREATE TABLE chat_schema.messages(id text PRIMARY KEY,ride_id text,sender_id text,sender_name text,content text,metadata jsonb DEFAULT '{}',idempotency_key text,pinned boolean DEFAULT false);
          CREATE TABLE chat_schema.message_recipients(message_id text,user_id text);
          CREATE TABLE chat_schema.reactions(message_id text,user_id text);
          CREATE TABLE chat_schema.cleared_chats(ride_id text,user_id text);
          SELECT auth_schema.install_account_guard('rental_schema.rental_listings',ARRAY['owner_user_id']);
          SELECT auth_schema.install_account_guard('rental_schema.bookings',ARRAY['renter_user_id']);
          SELECT auth_schema.install_account_guard('events_schema.events',ARRAY['creator_id']);
          SELECT auth_schema.install_account_guard('chat_schema.messages',ARRAY['sender_id']);
        """);
        String rental = java.nio.file.Files.readString(java.nio.file.Path.of("../rental-service/src/main/resources/db/migration/V51__account_erasure_contract.sql"));
        String events = java.nio.file.Files.readString(java.nio.file.Path.of("../event-service/migrations/051_account_erasure_contract.up.sql"));
        String chat = java.nio.file.Files.readString(java.nio.file.Path.of("../chat-service/account_erasure_v1.sql"));
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            db.execute("SET LOCAL search_path=events_schema,public");
            db.execute(rental);
            db.execute(events);
            db.execute(chat);
        });
    }
    private User account() {
        return users.save(User.builder().email(UUID.randomUUID()+"@example.com").fullName("Private name")
                .hashedPassword("unused-test-password").isVerified(true).role("ROLE_USER").build());
    }
    private UUID listing(UUID owner) {
        UUID listing=UUID.randomUUID();
        db.update("INSERT INTO rental_schema.rental_listings(id,owner_user_id,status,description) VALUES(?,?,'ACTIVE','Private description')",listing,owner);
        return listing;
    }
    private UUID booking(UUID listing,UUID renter,String status) {
        UUID booking=UUID.randomUUID();
        db.update("INSERT INTO rental_schema.bookings(id,listing_id,renter_user_id,status,total_amount) VALUES(?,?,?,?,500)",booking,listing,renter,status);
        return booking;
    }
    private UUID event(UUID owner) {
        UUID event=UUID.randomUUID();
        db.update("INSERT INTO events_schema.events(id,creator_id,status,visibility,title,capacity,attendee_count) VALUES(?,?,'PUBLISHED','PUBLIC','Private event',1,1)",event,owner);
        return event;
    }
    @Test void cleansEveryComponentAndRetriesWithoutDuplicateEmail() {
        User victim=account(), other=account(); UUID id=victim.getId();
        UUID owned=listing(id), pending=booking(owned,other.getId(),"PENDING"), completed=booking(owned,other.getId(),"COMPLETED");
        UUID asRenter=booking(listing(other.getId()),id,"COMPLETED");
        db.update("UPDATE rental_schema.bookings SET renter_name='Pickup rider',pickup_contact='Depot email' WHERE id IN (?,?)",completed,asRenter);
        db.update("UPDATE rental_schema.rental_listings SET pickup_instructions='Private gate' WHERE id=?",owned);
        UUID agency=UUID.randomUUID();
        db.update("INSERT INTO rental_schema.agencies(id,owner_user_id,name,contact_info) VALUES(?,?,?,?)",agency,id,"Private agency","private@example.com");
        db.update("INSERT INTO rental_schema.rental_owners(user_id,business_name) VALUES(?,?)",id,"Private name");
        UUID ownEvent=event(id), joined=event(other.getId());
        db.update("INSERT INTO events_schema.event_attendees(event_id,user_id,status) VALUES(?,?,'GOING'),(?,?,'WAITLISTED')",joined,id,joined,other.getId());
        String message=UUID.randomUUID().toString(), reply=UUID.randomUUID().toString();
        UUID room=UUID.randomUUID();
        if (Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('rides_schema.rides') IS NOT NULL",Boolean.class))) db.update("INSERT INTO rides_schema.rides(id,creator_id,title,status) VALUES(?,?,'Test room','ACTIVE')",room,other.getId());
        db.update("INSERT INTO chat_schema.messages(id,ride_id,sender_id,sender_name,content) VALUES(?,?,?,'Private name','Private text')",message,room.toString(),id.toString());
        db.update("INSERT INTO chat_schema.messages(id,ride_id,sender_id,content,metadata) VALUES(?,?,?,'Reply',jsonb_build_object('reply_to',?::text,'reply',jsonb_build_object('sender','Private name','content','Private text'),'mentions',jsonb_build_array(?::text)))",reply,room.toString(),other.getId().toString(),message,id.toString());
        db.update("INSERT INTO chat_schema.message_recipients VALUES(?,?)",message,id.toString());
        db.update("INSERT INTO auth_schema.refresh_tokens(id,token,user_id,expires_at) VALUES(?,?,?,now()+interval '1 day')",UUID.randomUUID(),UUID.randomUUID().toString(),id);
        service.adminDeleteUser(id,other.getId());
        service.adminDeleteUser(id,other.getId());
        assertThat(users.existsById(id)).isFalse();
        assertThat(db.queryForObject("SELECT status FROM rental_schema.bookings WHERE id=?",String.class,pending)).isEqualTo("CANCELLED");
        assertThat(db.queryForObject("SELECT total_amount FROM rental_schema.bookings WHERE id=?",Integer.class,completed)).isEqualTo(500);
        assertThat(db.queryForObject("SELECT status FROM rental_schema.rental_listings WHERE id=?",String.class,owned)).isEqualTo("INACTIVE");
        assertThat(db.queryForObject("SELECT pickup_instructions FROM rental_schema.rental_listings WHERE id=?",String.class,owned)).isNull();
        assertThat(db.queryForObject("SELECT pickup_contact FROM rental_schema.bookings WHERE id=?",String.class,completed)).isNull();
        assertThat(db.queryForObject("SELECT renter_name FROM rental_schema.bookings WHERE id=?",String.class,completed)).isEqualTo("Pickup rider");
        assertThat(db.queryForObject("SELECT renter_name FROM rental_schema.bookings WHERE id=?",String.class,asRenter)).isNull();
        assertThat(db.queryForObject("SELECT pickup_contact FROM rental_schema.bookings WHERE id=?",String.class,asRenter)).isEqualTo("Depot email");
        assertThat(db.queryForObject("SELECT contact_info FROM rental_schema.agencies WHERE id=?",String.class,agency)).isNull();
        assertThat(db.queryForObject("SELECT status FROM events_schema.events WHERE id=?",String.class,ownEvent)).isEqualTo("DELETED");
        assertThat(db.queryForObject("SELECT status FROM events_schema.event_attendees WHERE event_id=? AND user_id=?",String.class,joined,other.getId())).isEqualTo("GOING");
        assertThat(db.queryForObject("SELECT attendee_count FROM events_schema.events WHERE id=?",Integer.class,joined)).isEqualTo(1);
        assertThat(db.queryForObject("SELECT sender_name FROM chat_schema.messages WHERE id=?",String.class,message)).isEqualTo("Deleted rider");
        assertThat(db.queryForObject("SELECT metadata::text FROM chat_schema.messages WHERE id=?",String.class,reply)).doesNotContain("Private name","Private text",id.toString());
        assertThat(db.queryForObject("SELECT count(*) FROM auth_schema.refresh_tokens WHERE user_id=?",Integer.class,id)).isZero();
        assertThat(db.queryForObject("SELECT count(*) FROM auth_schema.outbox_events WHERE topic='account.deleted' AND payload::jsonb->>'userId'=?",Integer.class,id.toString())).isEqualTo(1);
        assertThatThrownBy(() -> listing(id)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
    @Test void activeRentalsBlockDeletionWithoutPartialCleanup() {
        User victim=account(), other=account(); UUID listing=listing(victim.getId()); booking(listing,other.getId(),"ACTIVE");
        assertThatThrownBy(() -> service.adminDeleteUser(victim.getId(),other.getId()))
                .isInstanceOfSatisfying(ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        assertThat(users.existsById(victim.getId())).isTrue();
        assertThat(db.queryForObject("SELECT status FROM rental_schema.rental_listings WHERE id=?",String.class,listing)).isEqualTo("ACTIVE");
        assertThat(db.queryForObject("SELECT count(*) FROM auth_schema.account_deletions WHERE user_id=?",Integer.class,victim.getId())).isZero();
    }
    @Test void outerRollbackRestoresCrossServiceChangesAndReceipt() {
        User victim=account(), other=account(); UUID pending=booking(listing(other.getId()),victim.getId(),"CONFIRMED");
        new TransactionTemplate(transactions).executeWithoutResult(tx -> { service.adminDeleteUser(victim.getId(),other.getId()); tx.setRollbackOnly(); });
        assertThat(users.existsById(victim.getId())).isTrue();
        assertThat(db.queryForObject("SELECT status FROM rental_schema.bookings WHERE id=?",String.class,pending)).isEqualTo("CONFIRMED");
        assertThat(db.queryForObject("SELECT count(*) FROM auth_schema.account_deletions WHERE user_id=?",Integer.class,victim.getId())).isZero();
    }
    @Test void unavailableComponentPreventsPartialDeletion() {
        User victim=account(), other=account();
        Object original=org.springframework.test.util.ReflectionTestUtils.getField(deletion,"requiredTables");
        try {
            org.springframework.test.util.ReflectionTestUtils.setField(deletion,"requiredTables","missing_schema.missing_table");
            assertThatThrownBy(() -> service.adminDeleteUser(victim.getId(),other.getId()))
                    .isInstanceOfSatisfying(ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(503));
            assertThat(users.existsById(victim.getId())).isTrue();
        } finally { org.springframework.test.util.ReflectionTestUtils.setField(deletion,"requiredTables",original); }
    }
    @Test void coordinatorWithOnlyContractGrantsCleansOwnerData() {
        User victim=account(), other=account();
        UUID ownedListing=listing(victim.getId()), ownedEvent=event(victim.getId());
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            db.execute("CREATE ROLE erasure_coordinator");
            for (String function : java.util.List.of("rental_schema.erase_account_v1(uuid,boolean)",
                    "events_schema.erase_account_v1(uuid,boolean)", "chat_schema.erase_account_v1(uuid,uuid[])",
                    "chat_schema.erase_room_v1(text)")) {
                assertThat(db.queryForObject("SELECT has_function_privilege('erasure_coordinator',?,'EXECUTE')",Boolean.class,function)).isFalse();
            }
            db.execute("""
                GRANT USAGE ON SCHEMA auth_schema,chat_schema,rental_schema,events_schema TO erasure_coordinator;
                GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA auth_schema TO erasure_coordinator;
                GRANT SELECT ON chat_schema.erasure_accounts_v1,chat_schema.erasure_rooms_v1,
                    rental_schema.erasure_accounts_v1,events_schema.erasure_accounts_v1 TO erasure_coordinator;
                GRANT EXECUTE ON FUNCTION chat_schema.erase_account_v1(uuid,uuid[]),chat_schema.erase_room_v1(text),
                    rental_schema.erase_account_v1(uuid,boolean),events_schema.erase_account_v1(uuid,boolean)
                    TO erasure_coordinator;
                """);
            boolean sharedRides = Boolean.TRUE.equals(db.queryForObject("SELECT to_regnamespace('rides_schema') IS NOT NULL",Boolean.class));
            UUID room = UUID.randomUUID();
            if (sharedRides) {
                db.update("INSERT INTO rides_schema.rides(id,creator_id,title,status) VALUES(?,?,'Owned room','PLANNED')",room,victim.getId());
                db.update("INSERT INTO chat_schema.messages(id,ride_id,sender_id,content) VALUES(?,?,?,'Room message')",UUID.randomUUID().toString(),room.toString(),other.getId().toString());
                db.execute("""
                    GRANT USAGE ON SCHEMA rides_schema TO erasure_coordinator;
                    GRANT SELECT ON rides_schema.erasure_rooms_v1 TO erasure_coordinator;
                    GRANT EXECUTE ON FUNCTION rides_schema.lock_erasure_rooms_v1(uuid),rides_schema.erasure_ready_v1()
                        TO erasure_coordinator;
                    """);
            }
            db.execute("SET LOCAL ROLE erasure_coordinator");
            assertThat(db.queryForObject("SELECT has_table_privilege(current_user,'rental_schema.rental_listings','UPDATE')",Boolean.class)).isFalse();
            assertThat(db.queryForObject("SELECT has_table_privilege(current_user,'events_schema.events','SELECT')",Boolean.class)).isFalse();
            service.adminDeleteUser(victim.getId(),other.getId());
            deletion.reconcileOrphans();
            db.execute("RESET ROLE");
            if (sharedRides) {
                assertThat(db.queryForObject("SELECT count(*) FROM rides_schema.rides WHERE id=?",Integer.class,room)).isZero();
                assertThat(db.queryForObject("SELECT count(*) FROM chat_schema.messages WHERE ride_id=?",Integer.class,room.toString())).isZero();
            }
            assertThat(db.queryForObject("SELECT status FROM rental_schema.rental_listings WHERE id=?",String.class,ownedListing)).isEqualTo("INACTIVE");
            assertThat(db.queryForObject("SELECT status FROM events_schema.events WHERE id=?",String.class,ownedEvent)).isEqualTo("DELETED");
            tx.setRollbackOnly();
        });
    }
    @Test void installedOwnerAwaitingItsContractKeepsTheAccountIntact() {
        User victim=account(), other=account();
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            db.execute("ALTER FUNCTION rental_schema.erase_account_v1(uuid,boolean) RENAME TO erasure_under_upgrade");
            assertThatThrownBy(() -> service.adminDeleteUser(victim.getId(),other.getId()))
                    .isInstanceOfSatisfying(ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(503));
            tx.setRollbackOnly();
        });
        assertThat(users.existsById(victim.getId())).isTrue();
        assertThat(deletion.completed(victim.getId())).isFalse();
    }
    @Test void unresolvedPaidTicketsRollBackEarlierRentalCleanup() {
        User victim=account(), other=account();
        UUID pending=booking(listing(victim.getId()),other.getId(),"CONFIRMED"), ownedEvent=event(victim.getId());
        db.update("INSERT INTO events_schema.event_tickets(event_id,user_id,price_paid,status) VALUES(?,?,100,'CONFIRMED')",ownedEvent,other.getId());
        assertThatThrownBy(() -> service.adminDeleteUser(victim.getId(),other.getId()))
                .isInstanceOfSatisfying(ResponseStatusException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(409));
        assertThat(users.existsById(victim.getId())).isTrue();
        assertThat(db.queryForObject("SELECT status FROM rental_schema.bookings WHERE id=?",String.class,pending)).isEqualTo("CONFIRMED");
    }
    @Test void repairsLegacyOrphansWithoutLosingActiveFinancialRecordsOrDuplicatingCases() {
        User victim=account(), other=account(); UUID listing=listing(victim.getId());
        UUID active=booking(listing,other.getId(),"ACTIVE");
        UUID room=UUID.randomUUID(); String message=UUID.randomUUID().toString();
        boolean sharedRides=Boolean.TRUE.equals(db.queryForObject("SELECT to_regclass('rides_schema.rides') IS NOT NULL",Boolean.class));
        if (sharedRides) {
            db.update("INSERT INTO rides_schema.rides(id,creator_id,title,status) VALUES(?,?,'Legacy room','PLANNED')",room,victim.getId());
            db.update("INSERT INTO chat_schema.messages(id,ride_id,sender_id,content) VALUES(?,?,?,'Group message')",message,room.toString(),other.getId().toString());
        }
        db.update("INSERT INTO rental_schema.agencies(id,owner_user_id,name,contact_info) VALUES(?,?,?,?)",UUID.randomUUID(),victim.getId(),"Old agency","private@example.com");
        // Simulate the old implementation/manual database deletion.
        db.update("DELETE FROM auth_schema.users WHERE id=?",victim.getId());
        deletion.reconcileOrphans(); deletion.reconcileOrphans();
        assertThat(db.queryForObject("SELECT status FROM rental_schema.rental_listings WHERE id=?",String.class,listing)).isEqualTo("INACTIVE");
        assertThat(db.queryForObject("SELECT status FROM rental_schema.bookings WHERE id=?",String.class,active)).isEqualTo("ACTIVE");
        assertThat(db.queryForObject("SELECT count(*) FROM auth_schema.support_cases WHERE reference=?",Integer.class,active.toString())).isEqualTo(1);
        assertThat(db.queryForObject("SELECT count(*) FROM auth_schema.account_deletions WHERE user_id=?",Integer.class,victim.getId())).isEqualTo(1);
        if (sharedRides) assertThat(db.queryForObject("SELECT count(*) FROM chat_schema.messages WHERE id=?",Integer.class,message)).isZero();
    }
}
