package com.ridersync.rides;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.service.RideService;
import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.service.JspritOptimizerService;
import jakarta.persistence.EntityManager;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest(properties = {"spring.jpa.hibernate.ddl-auto=validate", "spring.jpa.properties.hibernate.generate_statistics=true"})
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
@Import({RideService.class, com.ridersync.rides.service.RideDraftService.class})
@Testcontainers
@org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
class OrderedLocationSnapshotIntegrationTest {
    @Container static PostgreSQLContainer<?> postgres=new PostgreSQLContainer<>("postgres:15-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",postgres::getJdbcUrl);
        registry.add("spring.datasource.username",postgres::getUsername);
        registry.add("spring.datasource.password",postgres::getPassword);
    }
    @Autowired RideRepository rides;
    @Autowired RideService service;
    @Autowired EntityManager entityManager;
    @MockitoBean GraphHopperClient graphHopper;
    @MockitoBean RideEventPublisher publisher;
    @MockitoBean JspritOptimizerService optimizer;
    @MockitoBean AuthServiceClient auth;

    @Autowired com.ridersync.rides.repository.RideParticipantRepository participants;
    @Autowired com.ridersync.rides.repository.RideLocationSnapshotRepository snapshots;

    private UUID acceptedRide(UUID user) {
        Ride ride = rides.save(Ride.builder().creatorId(user).title("Location precision test").status("ACTIVE").privacy("PRIVATE").build());
        participants.save(com.ridersync.rides.domain.RideParticipant.builder().rideId(ride.getId()).userId(user).role("LEADER").status("ACCEPTED").build());
        return ride.getId();
    }

    @Test void freshMembershipChecksUseOneQueryAndPreserveAllMembershipStates() {
        UUID user=UUID.randomUUID(), outsider=UUID.randomUUID();
        UUID ride=acceptedRide(user);
        var statistics=entityManager.getEntityManagerFactory().unwrap(SessionFactory.class).getStatistics();
        statistics.clear();
        var member=service.getMembership(ride,user);
        assertTrue(member.isMember()); assertEquals("ACCEPTED",member.getStatus());
        assertEquals(1,statistics.getPrepareStatementCount());
        assertFalse(service.getMembership(ride,outsider).isMember());
        participants.save(com.ridersync.rides.domain.RideParticipant.builder().rideId(ride).userId(outsider).role("RIDER").status("INVITED").build());
        assertEquals("INVITED",service.getMembership(ride,outsider).getStatus());
        var legacy=rides.save(Ride.builder().creatorId(user).title("Legacy creator").status("ACTIVE").privacy("PRIVATE").build());
        assertTrue(service.getMembership(legacy.getId(),user).isMember());
        assertEquals("ACCEPTED",service.getMembership(legacy.getId(),user).getStatus());
    }

    @Test @org.springframework.transaction.annotation.Transactional
    void backgroundSnapshotReadsArePersonalAndExpire() {
        UUID owner = UUID.randomUUID(), friend = UUID.randomUUID();
        UUID ride = acceptedRide(owner);
        participants.save(com.ridersync.rides.domain.RideParticipant.builder()
                .rideId(ride).userId(friend).role("RIDER").status("ACCEPTED").build());
        service.saveLocationSnapshot(ride, owner, 10.0, 76.0, 0.0, 0.0);
        assertTrue(service.getRideLocationSnapshots(ride, friend).isEmpty());
        assertEquals(1, service.getRideLocationSnapshots(ride, owner).size());

        snapshots.upsertLatest(UUID.randomUUID(), ride, friend, 9.0, 75.0, 0.0, 0.0,
                java.time.ZonedDateTime.now().minusHours(25));
        assertTrue(service.getRideLocationSnapshots(ride, friend).isEmpty());
        service.purgeExpiredLocationSnapshots();
        assertTrue(snapshots.findByRideIdAndUserId(ride, friend).isEmpty());
        assertTrue(snapshots.findByRideIdAndUserId(ride, owner).isPresent());
    }

    @Test void lateRequestsCannotRewindSnapshotsAndCoordinatesStayExact() throws Exception {
        UUID user = UUID.randomUUID();
        UUID ride = acceptedRide(user);
        var latest = java.time.ZonedDateTime.now().minusSeconds(1);
        service.saveLocationSnapshot(ride, user, 9.123456789012, 76.123456789012, 12.3, 48.5, latest);
        service.saveLocationSnapshot(ride, user, 8.0, 75.0, 10.0, 0.0, latest.minusSeconds(1));
        var stored = snapshots.findByRideIdAndUserId(ride, user).orElseThrow();
        assertEquals(9.123456789012, stored.getLatitude());
        assertEquals(76.123456789012, stored.getLongitude());
        assertEquals(12.3, stored.getSpeedKmh());
        assertEquals(48.5, stored.getHeading());
        assertFalse(new com.fasterxml.jackson.databind.ObjectMapper().findAndRegisterModules().writeValueAsString(stored).contains("observedAt"));
    }

    @Test void simultaneousFirstWritesRemainOneSnapshotAndOtherRidesStayIsolated() throws Exception {
        UUID user = UUID.randomUUID();
        UUID ride = acceptedRide(user), other = acceptedRide(user);
        var latest = java.time.ZonedDateTime.now().minusSeconds(1);
        var start = new java.util.concurrent.CountDownLatch(1);
        try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var old = executor.submit(() -> { start.await(); return service.saveLocationSnapshot(ride,user,8.0,75.0,0.0,0.0,latest.minusSeconds(1)); });
            var fresh = executor.submit(() -> { start.await(); return service.saveLocationSnapshot(ride,user,9.123456789012,76.123456789012,0.0,0.0,latest); });
            start.countDown();
            old.get(10,java.util.concurrent.TimeUnit.SECONDS); fresh.get(10,java.util.concurrent.TimeUnit.SECONDS);
        }
        service.saveLocationSnapshot(other,user,10.0,77.0,0.0,0.0,latest);
        assertEquals(1,snapshots.findByRideId(ride).size());
        assertEquals(9.123456789012,snapshots.findByRideId(ride).get(0).getLatitude());
        assertEquals(10.0,snapshots.findByRideId(other).get(0).getLatitude());
        UUID outsider=UUID.randomUUID();
        assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> service.saveLocationSnapshot(ride,outsider,1.0,1.0,0.0,0.0,latest));
        assertTrue(snapshots.findByRideIdAndUserId(ride,outsider).isEmpty());
    }
}
