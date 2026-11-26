package com.ridersync.auth;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.repository.UserRepository;
import com.ridersync.auth.service.UserService;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.assertThat;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AdminAccountDeletionIntegrationTest extends AbstractIntegrationTest {
    @Autowired TestRestTemplate http;
    @Autowired UserRepository users;
    @Autowired UserService service;
    @Autowired PasswordEncoder passwords;
    @Autowired JdbcTemplate db;
    @Autowired DataSource source;
    @Autowired PlatformTransactionManager transactions;
    private UUID legacyRide;
    private final String rideMigrations="filesystem:../ride-service/src/main/resources/db/migration";

    @BeforeAll void sharedDatabaseMigrationsRepairPreviouslyDeletedRiders() {
        http.getRestTemplate().setRequestFactory(new org.springframework.http.client.JdkClientHttpRequestFactory());
        Flyway.configure().dataSource(source).schemas("rides_schema").defaultSchema("rides_schema")
                .locations(rideMigrations).target("9").load().migrate();
        UUID missing=UUID.randomUUID(); legacyRide=UUID.randomUUID();
        db.update("INSERT INTO rides_schema.rides(id,creator_id,title,status) VALUES(?,?,?,'ACTIVE')",legacyRide,missing,"Legacy deleted leader");
        db.update("INSERT INTO rides_schema.ride_participants(id,ride_id,user_id) VALUES(?,?,?)",UUID.randomUUID(),legacyRide,missing);
        db.update("INSERT INTO rides_schema.ride_location_snapshots(id,ride_id,user_id,latitude,longitude) VALUES(?,?,?,9,76)",UUID.randomUUID(),legacyRide,missing);
        db.update("INSERT INTO rides_schema.rider_statuses(ride_id,user_id,status) VALUES(?,?,'READY')",legacyRide,missing);
        Flyway.configure().dataSource(source).schemas("rides_schema").defaultSchema("rides_schema")
                .locations(rideMigrations).target("10").load().migrate();
        assertThat(db.queryForObject("SELECT status FROM rides_schema.rides WHERE id=?",String.class,legacyRide)).isEqualTo("CANCELLED");
        Flyway.configure().dataSource(source).schemas("rides_schema").defaultSchema("rides_schema")
                .locations(rideMigrations).load().migrate();
    }
    private User account(String role) {
        return users.save(User.builder().email(UUID.randomUUID()+"@example.com").fullName("Deletion test rider")
                .hashedPassword(passwords.encode("Original123!")).isVerified(true).role(role).build());
    }
    private Map login(User user) {
        var response=http.postForEntity("/api/v1/auth/login",Map.of("email",user.getEmail(),"password","Original123!"),Map.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK); return response.getBody();
    }
    private UUID ride(UUID creator,String status) {
        UUID id=UUID.randomUUID();
        db.update("INSERT INTO rides_schema.rides(id,creator_id,title,status,privacy) VALUES(?,?,?,?,'PRIVATE')",id,creator,"Group ride",status);
        db.update("INSERT INTO rides_schema.waypoints(id,ride_id,sequence_order,location_name,latitude,longitude) VALUES(?,?,0,'Meeting point',9,76)",UUID.randomUUID(),id);
        return id;
    }
    private void participant(UUID ride,UUID user) {
        db.update("INSERT INTO rides_schema.ride_participants(id,ride_id,user_id) VALUES(?,?,?)",UUID.randomUUID(),ride,user);
        db.update("INSERT INTO rides_schema.ride_location_snapshots(id,ride_id,user_id,latitude,longitude) VALUES(?,?,?,9,76)",UUID.randomUUID(),ride,user);
        db.update("INSERT INTO rides_schema.rider_statuses(ride_id,user_id,status) VALUES(?,?,'READY')",ride,user);
    }
    private HttpHeaders bearer(String token) { var headers=new HttpHeaders(); headers.setBearerAuth(token); return headers; }
    private long count(String table,String column,UUID id) { return db.queryForObject("SELECT count(*) FROM "+table+" WHERE "+column+"=?",Long.class,id); }

    @Test void removesOwnedRidesMembershipAndCredentialsAndQueuesOneEmailWithoutRemovingOtherAccountsRides() {
        User admin=account("ROLE_ADMIN"), victim=account("ROLE_USER"), other=account("ROLE_USER");
        Map adminLogin=login(admin), deletedLogin=login(victim), otherLogin=login(other);
        UUID group=ride(other.getId(),"ACTIVE");
        var ownedRides=java.util.List.of(ride(victim.getId(),"PUBLISHED"),ride(victim.getId(),"ACTIVE"),
                ride(victim.getId(),"COMPLETED"),ride(victim.getId(),"CANCELLED"));
        participant(group,victim.getId()); participant(group,other.getId());
        for(UUID owned:ownedRides) { participant(owned,victim.getId()); participant(owned,other.getId()); }
        var path="/api/v1/admin/users/"+victim.getId();
        assertThat(http.exchange(path,HttpMethod.DELETE,new HttpEntity<>(bearer((String)otherLogin.get("access_token"))),String.class).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(users.existsById(victim.getId())).isTrue();
        assertThat(http.exchange(path,HttpMethod.DELETE,new HttpEntity<>(bearer((String)adminLogin.get("access_token"))),String.class).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(users.existsById(victim.getId())).isFalse();
        for(String table:java.util.List.of("rides_schema.ride_participants","rides_schema.ride_location_snapshots","rides_schema.rider_statuses","auth_schema.refresh_tokens")) {
            assertThat(count(table,"user_id",victim.getId())).isZero();
        }
        assertThat(count("rides_schema.ride_participants","user_id",other.getId())).isEqualTo(1);
        assertThat(count("rides_schema.rides","id",group)).isEqualTo(1);
        assertThat(count("rides_schema.waypoints","ride_id",group)).isEqualTo(1);
        assertThat(count("rides_schema.ride_location_snapshots","user_id",other.getId())).isEqualTo(1);
        assertThat(count("rides_schema.rider_statuses","user_id",other.getId())).isEqualTo(1);
        for(UUID owned:ownedRides) {
            assertThat(count("rides_schema.rides","id",owned)).isZero();
            for(String table:java.util.List.of("rides_schema.waypoints","rides_schema.ride_participants","rides_schema.ride_location_snapshots","rides_schema.rider_statuses")) {
                assertThat(count(table,"ride_id",owned)).isZero();
            }
        }
        assertThat(http.exchange("/api/v1/users/me",HttpMethod.GET,new HttpEntity<>(bearer((String)deletedLogin.get("access_token"))),String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(http.postForEntity("/api/v1/auth/refresh",Map.of("refresh_token",deletedLogin.get("refresh_token")),String.class).getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(http.exchange(path,HttpMethod.DELETE,new HttpEntity<>(bearer((String)adminLogin.get("access_token"))),String.class).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(db.queryForObject("SELECT count(*) FROM auth_schema.outbox_events WHERE topic='account.deleted' AND payload::jsonb->>'userId'=?",Long.class,victim.getId().toString())).isEqualTo(1);
        assertThat(db.queryForObject("SELECT payload::jsonb->>'email' FROM auth_schema.outbox_events WHERE topic='account.deleted' AND payload::jsonb->>'userId'=?",String.class,victim.getId().toString())).isEqualTo(victim.getEmail());
        assertThat(db.queryForObject("SELECT actor_id FROM auth_schema.audit_log WHERE action='ADMIN_ACCOUNT_DELETED' AND target_id=?",UUID.class,victim.getId().toString())).isEqualTo(admin.getId());
    }
    @Autowired com.ridersync.auth.service.PlatformAccountDeletion coordinator;

    @Test void coreErasureAndReceiptRepairWorkWhenRideMigratedBeforeAuth() {
        new TransactionTemplate(transactions).executeWithoutResult(tx->{
            // Recreate the already-deployed V10/V11 split-schema shape in this disposable transaction.
            db.execute("""
                ALTER TABLE rides_schema.rides DROP CONSTRAINT creator_account;
                ALTER TABLE rides_schema.ride_participants DROP CONSTRAINT participant_account;
                ALTER TABLE rides_schema.ride_location_snapshots DROP CONSTRAINT snapshot_account;
                ALTER TABLE rides_schema.rider_statuses DROP CONSTRAINT rider_status_account;
                """);
            var officer=account("ROLE_ADMIN"); var victim=account("ROLE_USER"); users.flush();
            var group=ride(officer.getId(),"ACTIVE"); var owned=ride(victim.getId(),"ACTIVE");
            db.update("INSERT INTO rides_schema.roll_calls(ride_id,phase) VALUES(?,'DEPARTURE')",group);
            participant(group,victim.getId());
            UUID old=UUID.randomUUID(), legacy=ride(old,"ACTIVE");
            participant(group,old);
            db.update("INSERT INTO auth_schema.account_deletions(user_id) VALUES(?)",old);

            UUID incidentOnly=UUID.randomUUID(),club=UUID.randomUUID(),report=UUID.randomUUID();
            db.update("INSERT INTO rides_schema.clubs(id,name,owner_id,request_id) VALUES(?,?,?,?)",club,"Fixture "+club,officer.getId(),UUID.randomUUID());
            db.update("INSERT INTO rides_schema.club_members(club_id,user_id,display_name,status,role) VALUES(?,?,'Officer','ACCEPTED','OWNER')",club,officer.getId());
            db.update("INSERT INTO rides_schema.club_incidents(id,club_id,reporter_id,subject_id,alternate,category,description) VALUES(?,?,?,?,false,'NEAR_MISS','Fixture')",report,club,officer.getId(),incidentOnly);
            db.update("INSERT INTO auth_schema.account_deletions(user_id) VALUES(?)",incidentOnly);
            service.adminDeleteUser(victim.getId(),officer.getId());
            coordinator.reconcileOrphans(); coordinator.reconcileOrphans();
            assertThat(count("rides_schema.rides","id",owned)).isZero();
            assertThat(count("rides_schema.rides","id",legacy)).isZero();
            assertThat(db.queryForObject("SELECT subject_id FROM rides_schema.club_incidents WHERE id=?",UUID.class,report)).isNull();
            assertThat(db.queryForObject("SELECT ride_cleanup_version FROM auth_schema.account_deletions WHERE user_id=?",Integer.class,incidentOnly)).isOne();
            for(UUID erased:java.util.List.of(victim.getId(),old))
                for(String table:java.util.List.of("ride_participants","roll_call_members","ride_location_snapshots","rider_statuses"))
                    assertThat(count("rides_schema."+table,"user_id",erased)).isZero();
            assertThat(db.queryForObject("SELECT rides_schema.roll_call_unaccounted(?)",Long.class,group)).isEqualTo(2L);
            assertThat(count("auth_schema.account_deletions","user_id",old)).isEqualTo(1);
            tx.setRollbackOnly();
        });
    }

    @Test void aRolledBackDeletionRestoresMembershipAndDoesNotQueueAnEmail() {
        User victim=account("ROLE_USER"), leader=account("ROLE_ADMIN"); UUID group=ride(leader.getId(),"ACTIVE"),owned=ride(victim.getId(),"ACTIVE");
        participant(group,victim.getId()); participant(owned,leader.getId());
        new TransactionTemplate(transactions).executeWithoutResult(transaction -> {
            service.adminDeleteUser(victim.getId(),leader.getId()); transaction.setRollbackOnly();
        });
        assertThat(users.existsById(victim.getId())).isTrue();
        assertThat(count("rides_schema.ride_participants","user_id",victim.getId())).isEqualTo(1);
        assertThat(count("rides_schema.ride_location_snapshots","user_id",victim.getId())).isEqualTo(1);
        assertThat(count("rides_schema.rides","id",owned)).isEqualTo(1);
        for(String table:java.util.List.of("rides_schema.waypoints","rides_schema.ride_participants","rides_schema.ride_location_snapshots","rides_schema.rider_statuses")) {
            assertThat(count(table,"ride_id",owned)).isEqualTo(1);
        }
        assertThat(db.queryForObject("SELECT count(*) FROM auth_schema.outbox_events WHERE topic='account.deleted' AND payload::jsonb->>'userId'=?",Long.class,victim.getId().toString())).isZero();
    }
    @Test void repairsLegacyOrphansAndRejectsNewMembershipForAnAccountThatDoesNotExist() {
        assertThat(count("rides_schema.rides","id",legacyRide)).isZero();
        for(String table:java.util.List.of("rides_schema.ride_participants","rides_schema.ride_location_snapshots","rides_schema.rider_statuses")) assertThat(count(table,"ride_id",legacyRide)).isZero();
        UUID existingRide=ride(account("ROLE_USER").getId(),"ACTIVE");
        org.junit.jupiter.api.Assertions.assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->
                db.update("INSERT INTO rides_schema.ride_participants(id,ride_id,user_id) VALUES(?,?,?)",UUID.randomUUID(),existingRide,UUID.randomUUID()));
    }
}
