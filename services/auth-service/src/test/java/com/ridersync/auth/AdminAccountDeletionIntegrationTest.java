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
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.assertThat;

@TestPropertySource(properties = "REALTIME_AUTHORITY_ENABLED=true")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AdminAccountDeletionIntegrationTest extends AbstractIntegrationTest {
    @Autowired TestRestTemplate http;
    @Autowired UserRepository users;
    @Autowired UserService service;
    @Autowired PasswordEncoder passwords;
    @Autowired JdbcTemplate db;
    @Autowired DataSource source;
    @Autowired StringRedisTemplate live;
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
    private String liveRoom(UUID ride) {
        return "ride:tracking:{" + ride + "}:";
    }

    private void addLive(UUID ride, UUID rider) {
        String key = liveRoom(ride);
        for (String hash : java.util.List.of("latest", "seen", "sessions")) {
            live.opsForHash().put(key + hash, rider.toString(), "fixture");
        }
        for (String index : java.util.List.of("changes", "timestamps")) {
            live.opsForZSet().add(key + index, rider.toString(), 1);
        }
        live.opsForValue().set(key+"cursor", "1");
    }

    @Test void accountDeletionFencesEveryOwnedRiderAndPreservesOtherMembers() {
        User victim=account("ROLE_USER"), other=account("ROLE_ADMIN");
        UUID owner=victim.getId(), rider=other.getId(), owned=ride(owner,"ACTIVE"), joined=ride(rider,"ACTIVE");
        participant(owned,rider);
        participant(joined,owner);
        participant(joined,rider);
        for (UUID room : java.util.List.of(owned,joined)) {
            addLive(room, owner);
            addLive(room, rider);
        }
        addLive(owned, UUID.randomUUID());
        service.adminDeleteUser(owner, rider);
        service.adminDeleteUser(owner, rider);
        for (String suffix : java.util.List.of("latest","seen","sessions","timestamps","changes","cursor")) {
            assertThat(live.hasKey(liveRoom(owned)+suffix)).isFalse();
        }
        for (UUID id : java.util.List.of(owner,rider)) {
            String fence = live.<String,String>opsForHash().get(liveRoom(owned)+"fences",id.toString());
            assertThat(Long.parseLong(fence)).isPositive();
        }
        String key = liveRoom(joined);
        for (String suffix : java.util.List.of("latest","seen","sessions")) {
            assertThat(live.opsForHash().hasKey(key+suffix,owner.toString())).isFalse();
            assertThat(live.opsForHash().hasKey(key+suffix,rider.toString())).isTrue();
        }
        for (String suffix : java.util.List.of("timestamps","changes")) {
            assertThat(live.opsForZSet().score(key+suffix,owner.toString())).isNull();
            assertThat(live.opsForZSet().score(key+suffix,rider.toString())).isEqualTo(1.0);
        }
        assertThat(live.opsForHash().hasKey(key+"fences",owner.toString())).isTrue();
        assertThat(live.opsForHash().hasKey(key+"fences",rider.toString())).isFalse();
        assertThat(live.getExpire(key+"fences")).isBetween(1L,86400L);
        assertThat(live.hasKey(key+"cursor")).isTrue();
    }

    @Test void failedLiveRevocationBlocksAccountCascadeAndReceipt() {
        User victim=account("ROLE_USER"), admin=account("ROLE_ADMIN");
        UUID group=ride(admin.getId(),"ACTIVE");
        participant(group,victim.getId());
        live.opsForValue().set(liveRoom(group)+"fences","invalid-type");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.adminDeleteUser(victim.getId(),admin.getId()))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                    failure -> assertThat(failure.getStatusCode().value()).isEqualTo(503));
        assertThat(users.existsById(victim.getId())).isTrue();
        assertThat(count("auth_schema.account_deletions","user_id",victim.getId())).isZero();
        assertThat(count("rides_schema.ride_participants","user_id",victim.getId())).isEqualTo(1);
    }

    @Test void liveErasureRequiresOnlyExplicitContractGrant() {
        User victim=account("ROLE_USER"), admin=account("ROLE_ADMIN");
        UUID group=ride(admin.getId(),"ACTIVE");
        participant(group,victim.getId());
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            db.execute("""
                    CREATE ROLE live_cleanup;
                    GRANT USAGE ON SCHEMA rides_schema TO live_cleanup;
                    """);
            assertThat(db.queryForObject("""
                    SELECT has_function_privilege('live_cleanup','rides_schema.lock_live_erasure_v1(uuid)','EXECUTE')
                    """,Boolean.class)).isFalse();
            db.execute("""
                    GRANT EXECUTE ON FUNCTION rides_schema.lock_live_erasure_v1(uuid) TO live_cleanup;
                    SET LOCAL ROLE live_cleanup
                    """);
            assertThat(db.queryForObject("""
                    SELECT has_table_privilege(current_user,'rides_schema.ride_participants','SELECT')
                    """,Boolean.class)).isFalse();
            // Other owner schemas may be present in a shared suite. Exercise only the
            // Rides contract and the same advisory locks as the coordinator here.
            assertThat(db.queryForList("SELECT room FROM rides_schema.lock_live_erasure_v1(?)",
                    UUID.class, victim.getId())).containsExactly(group);
            tx.setRollbackOnly();
        });
    }

    @Test void missingLiveContractBlocksDeletion() {
        User victim=account("ROLE_USER"), admin=account("ROLE_ADMIN");
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            db.execute("ALTER FUNCTION rides_schema.lock_live_erasure_v1(uuid) RENAME TO erasure_upgrading");
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.adminDeleteUser(victim.getId(),admin.getId()))
                    .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                            failure -> assertThat(failure.getStatusCode().value()).isEqualTo(503));
            tx.setRollbackOnly();
        });
        assertThat(users.existsById(victim.getId())).isTrue();
    }

    @Test void missingAccountCascadeBlocksDeletion() {
        User victim=account("ROLE_USER"), admin=account("ROLE_ADMIN");
        UUID owned=ride(victim.getId(),"ACTIVE");
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            db.execute("ALTER TABLE rides_schema.rides DROP CONSTRAINT creator_account");
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.adminDeleteUser(victim.getId(),admin.getId()))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                        failure -> assertThat(failure.getStatusCode().value()).isEqualTo(503));
            tx.setRollbackOnly();
        });
        assertThat(users.existsById(victim.getId())).isTrue();
        assertThat(count("rides_schema.rides","id",owned)).isEqualTo(1);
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
