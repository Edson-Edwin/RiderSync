package com.ridersync.rides;

import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.domain.StopPlan;
import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.service.JspritOptimizerService;
import com.ridersync.rides.service.RideService;
import jakarta.persistence.EntityManager;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.HashSet;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest(showSql = false, properties = {"spring.jpa.hibernate.ddl-auto=validate", "spring.jpa.properties.hibernate.generate_statistics=true"})
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
@Import(RideService.class)
@Testcontainers
class RidePaginationIntegrationTest {
    @Container static PostgreSQLContainer<?> postgres=new PostgreSQLContainer<>("postgres:15-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",postgres::getJdbcUrl);
        registry.add("spring.datasource.username",postgres::getUsername);
        registry.add("spring.datasource.password",postgres::getPassword);
    }
    @Autowired RideRepository rides;
    @Autowired RideParticipantRepository participants;
    @Autowired RideService service;
    @Autowired EntityManager entityManager;
    @MockBean GraphHopperClient graphHopper;
    @MockBean RideEventPublisher publisher;
    @MockBean JspritOptimizerService optimizer;
    @MockBean AuthServiceClient auth;

    @Test void trackingRosterReadsOnlyAuthorizedIdsAndReflectsRemoval() {
        UUID creator = UUID.randomUUID(), rider = UUID.randomUUID(), invited = UUID.randomUUID();
        Ride ride = rides.save(Ride.builder().creatorId(creator).title("group")
                .privacy("PRIVATE").status("PLANNED").build());
        participants.save(RideParticipant.builder().rideId(ride.getId()).userId(rider)
                .role("RIDER").status("ACCEPTED").build());
        participants.save(RideParticipant.builder().rideId(ride.getId()).userId(invited)
                .role("RIDER").status("INVITED").build());
        entityManager.flush();
        entityManager.clear();
        var stats = entityManager.getEntityManagerFactory().unwrap(SessionFactory.class).getStatistics();
        stats.clear();
        assertEquals(List.of(creator, rider).stream().sorted().toList(),
                service.trackingMembers(ride.getId(), rider));
        assertEquals(0, stats.getEntityLoadCount());
        participants.deleteByRideIdAndUserId(ride.getId(), rider);
        entityManager.flush();
        assertEquals(List.of(creator), service.trackingMembers(ride.getId(), creator));
        var error = assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> service.trackingMembers(ride.getId(), rider));
        assertEquals(403, error.getStatusCode().value());
    }

    @Test void pagesAreBoundedAndWaypointsDoNotCauseNPlusOneQueries() {
        UUID creator=UUID.randomUUID();
        for(int i=0;i<5;i++) {
            Ride ride=Ride.builder().creatorId(creator).title("ride "+i).privacy(i==4?"PRIVATE":"PUBLIC").status("PLANNED").build();
            ride.getWaypoints().add(Waypoint.builder().ride(ride).sequenceOrder(0).latitude(9.0).longitude(76.0).build());
            rides.save(ride);
        }
        entityManager.flush();entityManager.clear();
        var statistics=entityManager.getEntityManagerFactory().unwrap(SessionFactory.class).getStatistics();
        statistics.clear();
        var first=service.getAllRides(null,false,creator,0,2,"","all");
        assertEquals(2,first.size());
        assertEquals(1,first.get(0).getWaypoints().size());
        assertEquals(2, statistics.getPrepareStatementCount(), "Legacy lists need only the page and waypoint queries");
        assertEquals(2, statistics.getEntityLoadCount(), "Only the page of rides should be hydrated");
        var second=service.getAllRides(null,false,creator,1,2,"","all");
        var ids=new HashSet<UUID>();first.forEach(r -> ids.add(r.getId()));
        assertEquals(2,second.size());second.forEach(r -> assertFalse(ids.contains(r.getId())));
        assertTrue(service.getAllRides(null,false,creator,2,2,"","all").isEmpty());
        assertEquals(5L,service.getMyStats(creator).get("total"));
        var publicPage = service.getRidePage(null, false, creator, 10, 2, "", "all");
        assertEquals(4L, publicPage.get("total"));
        assertEquals(2L, publicPage.get("total_pages"));
        assertTrue(((List<?>) publicPage.get("data")).isEmpty());
        assertEquals(5L, service.getRidePage(null, true, creator, 0, 2, "", "all").get("total"));
        assertEquals(0L, service.getRidePage(null, false, creator, 0, 2, "ride 4", "all").get("total"));
        assertEquals(0L, service.getRidePage(null, false, creator, 0, 2, "", "history").get("total"));
        UUID rider = UUID.randomUUID();
        participants.save(RideParticipant.builder().rideId(first.get(0).getId()).userId(rider).role("RIDER").status("ACCEPTED").build());
        participants.save(RideParticipant.builder().rideId(first.get(1).getId()).userId(rider).role("RIDER").status("INVITED").build());
        entityManager.flush();
        assertEquals(List.of(first.get(0).getId()), service.getRidePage(null, false, rider, 0, 2, "", "all").get("joined_ids"));
    }

    @Test void memberPagesPreserveStopPlansAndRefreshPrivateAccess() {
        UUID creator = UUID.randomUUID(), reader = UUID.randomUUID();
        var ride = Ride.builder().creatorId(creator).title("private ride").privacy("PRIVATE")
                .joinCode("TESTONLY").status("PLANNED").build();
        var plan = new StopPlan("REST", 10, "Water");
        var stop = Waypoint.builder().ride(ride).sequenceOrder(1).locationName("rest")
                .latitude(9.0).longitude(76.0).isStopover(true).build();
        stop.setStopPlan(plan);
        ride.getWaypoints().add(stop);
        ride.getWaypoints().add(Waypoint.builder().ride(ride).sequenceOrder(0)
                .locationName("start").latitude(9.0).longitude(76.0).build());
        rides.save(ride);
        participants.save(RideParticipant.builder().rideId(ride.getId()).userId(reader).status("ACCEPTED").build());
        entityManager.flush();
        entityManager.clear();
        var stats = entityManager.getEntityManagerFactory().unwrap(SessionFactory.class).getStatistics();
        stats.clear();

        var page = service.getRidePage(null, true, reader, 0, 24, "", "all");
        assertEquals(3, stats.getPrepareStatementCount());
        assertEquals(1, stats.getEntityLoadCount());
        assertEquals(List.of(ride.getId()), page.get("joined_ids"));
        var response = (RideDto.RideResponse) ((List<?>) page.get("data")).get(0);
        assertEquals(2, response.getParticipantCount());
        assertNull(response.getJoinCode());
        assertEquals(List.of("start", "rest"), response.getWaypoints().stream()
                .map(RideDto.WaypointResponse::getLocationName).toList());
        assertNull(response.getWaypoints().get(0).getStopPlan());
        assertEquals(plan, response.getWaypoints().get(1).getStopPlan());
        assertTrue(response.getWaypoints().get(1).getIsStopover());
        assertEquals("TESTONLY", service.getAllRides(null, true, creator).get(0).getJoinCode());

        participants.deleteByRideIdAndUserId(ride.getId(), reader);
        entityManager.flush();
        assertTrue(service.getAllRides(null, true, reader).isEmpty());
        assertTrue(service.getAllRides(null, false, null).isEmpty());
        assertEquals(1, service.getAllRides(null, true, creator).get(0).getParticipantCount());
    }
}
