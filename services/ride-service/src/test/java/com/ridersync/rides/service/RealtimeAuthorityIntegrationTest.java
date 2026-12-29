package com.ridersync.rides.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest(properties = {"spring.jpa.hibernate.ddl-auto=validate", "REALTIME_AUTHORITY_ENABLED=true",
        "realtime.authority.sync-delay-ms=600000"})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({RideService.class, RideRollCallService.class, RealtimeLocationAuthority.class})
@Testcontainers
@Transactional(propagation = Propagation.NOT_SUPPORTED)
class RealtimeAuthorityIntegrationTest {
    @Container static final PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:15-alpine");
    @Container static final GenericContainer<?> cache = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",postgres::getJdbcUrl);
        registry.add("spring.datasource.username",postgres::getUsername);
        registry.add("spring.datasource.password",postgres::getPassword);
    }

    @TestConfiguration static class Configuration {
        @Bean LettuceConnectionFactory redisConnectionFactory() {
            return new LettuceConnectionFactory(cache.getHost(), cache.getMappedPort(6379));
        }
        @Bean StringRedisTemplate redis(LettuceConnectionFactory factory) { return new StringRedisTemplate(factory); }
        @Bean ObjectMapper mapper() { return new ObjectMapper(); }
    }

    @Autowired RideService service;
    @Autowired RideRollCallService rollCall;
    @Autowired RealtimeLocationAuthority authority;
    @Autowired RideRepository rides;
    @Autowired RideParticipantRepository participants;
    @Autowired StringRedisTemplate redis;
    @Autowired JdbcTemplate db;
    @Autowired PlatformTransactionManager transactions;
    @MockBean GraphHopperClient graphHopper;
    @MockBean RideEventPublisher publisher;
    @MockBean JspritOptimizerService optimizer;
    @MockBean AuthServiceClient auth;

    private final UUID owner = UUID.randomUUID(), rider = UUID.randomUUID();
    private UUID ride;
    private String prefix;
    private final Instant time = Instant.now().minusSeconds(3).truncatedTo(ChronoUnit.MICROS);

    private void add(UUID user, String role) {
        participants.save(RideParticipant.builder().rideId(ride).userId(user).role(role).status("ACCEPTED").build());
    }

    @BeforeEach void fixture() {
        ride = rides.save(Ride.builder().creatorId(owner).title("Test").status("ACTIVE").privacy("PRIVATE").build()).getId();
        add(owner, "LEADER");
        add(rider, "RIDER");
        rollCall.act(ride, owner, RideRollCallService.Action.ENABLE, 0, null, null, null);
        prefix = "ride:tracking:{" + ride + "}:";
        redis.opsForHash().put(prefix+"seen", rider.toString(), time.toString());
        fix(ride, time, 12);
    }

    private void fix(UUID group, Instant timestamp, int speed) {
        redis.opsForHash().put(prefix+"latest", rider.toString(), """
            {"user_id":"%s","ride_id":"%s","latitude":12.3456789,"longitude":76.0,
             "speed_kmh":%d,"heading":0,"timestamp":"%s"}
            """.formatted(rider, group, speed, timestamp));
    }

    private RideRollCallService.Member member() {
        return rollCall.read(ride,owner).members().stream().filter(m -> m.userId().equals(rider)).findFirst().orElseThrow();
    }

    @Test void delayedHistoryCannotRepublishAStopOrLeakStoredLegacyRows() {
        db.update("""
                INSERT INTO rides_schema.ride_location_snapshots(ride_id,user_id,latitude,longitude,observed_at)
                VALUES (?,?,0.5,0.5, now()-interval '5 minutes')
                """,ride,rider);
        assertEquals(12.3456789, service.getRideLocationSnapshots(ride,owner).getFirst().getLatitude());
        fix(ride, time.plusSeconds(1), -1);
        assertNull(service.saveLocationSnapshot(ride, rider, 8.0, 9.0, 10.0, 0.0, time.atZone(ZoneOffset.UTC)));
        assertTrue(service.getRideLocationSnapshots(ride,owner).isEmpty());
        assertEquals(0.5,db.queryForObject("SELECT latitude FROM rides_schema.ride_location_snapshots WHERE ride_id=?",Double.class,ride));
        assertThrows(ResponseStatusException.class, () -> service.getRideLocationSnapshots(ride,UUID.randomUUID()));
        fix(UUID.randomUUID(),time,12);
        assertTrue(service.getRideLocationSnapshots(ride,owner).isEmpty());
        fix(ride,time.minus(25,ChronoUnit.HOURS),12);
        assertTrue(service.getRideLocationSnapshots(ride,owner).isEmpty());
    }

    @ParameterizedTest @ValueSource(booleans = {true,false})
    void timestampSurvivesRemovalAndLocationDoesNotResurface(boolean leave) {
        redis.opsForHash().put(prefix+"sessions", rider.toString(), UUID.randomUUID().toString());
        redis.opsForZSet().add(prefix+"timestamps", rider.toString(), 5);
        redis.opsForZSet().add(prefix+"changes", rider.toString(), 5);
        assertEquals(time, member().lastSeenAt());
        assertFalse(member().checkpointConfirmed());
        if (leave) service.leaveRide(ride,rider);
        else service.removeParticipant(ride,owner,rider);
        assertEquals(time,member().lastSeenAt());
        assertFalse(member().membershipActive());
        String fence = redis.<String,String>opsForHash().get(prefix+"fences",rider.toString());
        assertTrue(Long.parseLong(fence) >= ChronoUnit.MICROS.between(Instant.EPOCH,time));
        assertTrue(redis.getExpire(prefix+"fences") > 0);
        assertFalse(redis.opsForHash().hasKey(prefix+"seen",rider.toString()));
        assertFalse(redis.opsForHash().hasKey(prefix+"sessions",rider.toString()));
        assertFalse(redis.opsForHash().hasKey(prefix+"latest",rider.toString()));
        assertNull(redis.opsForZSet().score(prefix+"timestamps",rider.toString()));
        assertNull(redis.opsForZSet().score(prefix+"changes",rider.toString()));
        assertThrows(ResponseStatusException.class, () -> service.getRideLocationSnapshots(ride,rider));
        add(rider, "RIDER");
        assertTrue(service.getRideLocationSnapshots(ride,owner).isEmpty());
    }

    @Test void removalPublishesStopWithExactFenceTimestamp() throws Exception {
        var deliveries = new ArrayBlockingQueue<byte[]>(1);
        var listener = new RedisMessageListenerContainer();
        listener.setConnectionFactory(redis.getRequiredConnectionFactory());
        listener.addMessageListener((message, channel) -> deliveries.offer(message.getBody()),
                new ChannelTopic("ride:tracking:" + ride));
        listener.afterPropertiesSet();
        try {
            listener.start();
            service.removeParticipant(ride, owner, rider);
            byte[] event = deliveries.poll(3, TimeUnit.SECONDS);
            assertNotNull(event);
            var stop = new ObjectMapper().readTree(event);
            assertEquals(rider.toString(), stop.path("user_id").asText());
            assertEquals(ride.toString(), stop.path("ride_id").asText());
            assertTrue(stop.path("revoked").asBoolean());
            assertEquals(-1,stop.path("speed_kmh").asInt());
            assertEquals(0.0,stop.required("latitude").asDouble());
            assertEquals(0.0,stop.required("longitude").asDouble());
            var micros = ChronoUnit.MICROS.between(Instant.EPOCH, Instant.parse(stop.path("timestamp").asText()));
            assertEquals(Long.toString(micros),redis.opsForHash().get(prefix+"fences",rider.toString()));
        } finally {
            listener.destroy();
        }
    }

    @Test void freshMembershipCheckWaitsForUncommittedRemoval() throws Exception {
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var pending = new TransactionTemplate(transactions).execute(status -> {
                service.removeParticipant(ride, owner, rider);
                assertTrue(redis.opsForHash().hasKey(prefix+"fences",rider.toString()));
                var result = executor.submit(() -> service.getMembership(ride, rider).isMember());
                // Hold this transaction open until the other connection is demonstrably
                // waiting on the lock instead of relying on a delay between threads.
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
                while (System.nanoTime() < deadline && !result.isDone()) {
                    if (Boolean.TRUE.equals(db.queryForObject("""
                            SELECT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory'
                              AND NOT granted AND mode='ShareLock')
                            """, Boolean.class))) return result;
                    java.util.concurrent.locks.LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(10));
                }
                throw new AssertionError("membership check bypassed revocation barrier");
            });
            assertFalse(pending.get(3, TimeUnit.SECONDS));
        }
        assertThrows(ResponseStatusException.class, () -> service.trackingMembers(ride, rider));
    }

    @Test void noFenceForArbitraryUsers() {
        UUID stranger = UUID.randomUUID();
        service.removeParticipant(ride,owner,stranger);
        service.leaveRide(ride,stranger);
        assertFalse(redis.opsForHash().hasKey(prefix+"fences",stranger.toString()));
    }

    @Test void personalRollCallOnlyReturnsOwnLastObservation() {
        redis.opsForHash().put(prefix+"seen", owner.toString(), time.plusSeconds(1).toString());
        var self = rollCall.read(ride, rider).members();
        assertEquals(1, self.size());
        assertEquals(rider, self.getFirst().userId());
        assertEquals(time, self.getFirst().lastSeenAt());
    }

    @Test void checkpointCannotRegressAndSurvivesCacheExpiry() {
        authority.checkpoint();
        redis.opsForHash().put(prefix+"seen", rider.toString(), time.minusSeconds(1).toString());
        authority.checkpoint(ride);
        redis.delete(prefix+"seen");
        assertEquals(time,member().lastSeenAt());
        service.leaveRide(ride,rider);
        assertEquals(time,member().lastSeenAt());
    }

    @Test void deletingRideRevokesAllMembersAndClearsOrphanedState() {
        redis.opsForValue().set(prefix+"cursor","1");
        redis.opsForHash().put(prefix+"sessions",UUID.randomUUID().toString(),"orphan");
        assertThrows(ResponseStatusException.class, () -> service.deleteRide(ride,rider,false));
        assertTrue(redis.hasKey(prefix+"latest"));
        service.deleteRide(ride,owner,false);
        for (String suffix : java.util.List.of("latest","seen","sessions","cursor","changes","timestamps")) {
            assertFalse(redis.hasKey(prefix+suffix));
        }
        assertTrue(redis.opsForHash().hasKey(prefix+"fences",owner.toString()));
        assertTrue(redis.opsForHash().hasKey(prefix+"fences",rider.toString()));
    }

    @Test void failedRevocationCannotAcknowledgeRemoval() {
        redis.opsForValue().set(prefix+"fences", "unexpected-key-type");
        var ex = assertThrows(ResponseStatusException.class, () -> service.removeParticipant(ride,owner,rider));
        assertEquals(503,ex.getStatusCode().value());
        assertTrue(service.isRideMember(ride,rider));
    }
}
