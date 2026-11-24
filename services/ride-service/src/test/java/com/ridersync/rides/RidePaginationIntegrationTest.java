package com.ridersync.rides;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.service.RideService;
import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.service.JspritOptimizerService;
import jakarta.persistence.EntityManager;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.testcontainers.containers.PostgreSQLContainer;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.HashSet;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.when;

@DataJpaTest(properties = {"spring.jpa.hibernate.ddl-auto=validate", "spring.jpa.properties.hibernate.generate_statistics=true"})
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
@Import({RideService.class, com.ridersync.rides.service.RideDraftService.class})
class RidePaginationIntegrationTest {
    private static PostgreSQLContainer<?> postgres;

    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        String nativeUrl = System.getenv("RIDE_PAGINATION_JDBC_URL");
        if (nativeUrl != null && !nativeUrl.isBlank()) {
            registry.add("spring.datasource.url", () -> nativeUrl);
            registry.add("spring.datasource.username", () -> System.getenv("PGUSER"));
            registry.add("spring.datasource.password", () -> System.getenv("PGPASSWORD"));
        } else {
            postgres = new PostgreSQLContainer<>("postgres:15-alpine");
            postgres.start();
            registry.add("spring.datasource.url", postgres::getJdbcUrl);
            registry.add("spring.datasource.username", postgres::getUsername);
            registry.add("spring.datasource.password", postgres::getPassword);
        }
    }

    @AfterAll static void closeContainer() {
        if (postgres != null) postgres.stop();
    }

    @Autowired RideRepository rides;
    @Autowired com.ridersync.rides.repository.RideParticipantRepository participants;
    @Autowired RideService service;
    @Autowired EntityManager entityManager;
    @MockitoBean GraphHopperClient graphHopper;
    @MockitoBean RideEventPublisher publisher;
    @MockitoBean JspritOptimizerService optimizer;
    @MockitoBean AuthServiceClient auth;

    @MockitoBean Clock clock;
    private static final Instant MIDNIGHT_IN_INDIA = Instant.parse("2026-11-23T18:30:00Z");

    @BeforeEach void fixedClock() {
        when(clock.instant()).thenReturn(MIDNIGHT_IN_INDIA);
        when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    }

    @Test void scheduleFiltersAndCountsAgreeAtTheIndiaMidnightBoundary() {
        UUID owner = UUID.randomUUID(), rider = UUID.randomUUID();
        Ride due = plan(owner, "Due", "PLANNED", "2026-11-24T00:00:00+05:30", false);
        Ride late = plan(owner, "Late", "PUBLISHED", "2026-11-23T23:59:59.999999+05:30", false);
        Ride future = plan(owner, "Future", "PUBLISHED", "2026-11-23T18:30:00.000001Z", false);
        Ride instant = plan(owner, "Immediate", "PLANNED", null, true);
        Ride legacy = plan(owner, "Legacy", "PLANNED", null, false);
        Ride active = plan(owner, "In progress", "ACTIVE", "2026-11-23T22:00:00+05:30", false);
        Ride cancelled = plan(owner, "Cancelled", "CANCELLED", "2026-11-24T07:30:00+05:30", false);
        Ride finished = plan(owner, "Finished", "COMPLETED", "2026-11-23T08:00:00+05:30", false);
        late.setPrivacy("PRIVATE");
        rides.save(late);
        participants.save(com.ridersync.rides.domain.RideParticipant.builder().rideId(late.getId())
                .userId(rider).role("RIDER").status("ACCEPTED").build());
        entityManager.flush();
        entityManager.clear();

        assertEquals(Map.of(future.getId(), "UPCOMING", instant.getId(), "IMMEDIATE"), states(owner, true, "upcoming"));
        assertEquals(Map.of(late.getId(), "OVERDUE", due.getId(), "OVERDUE"), states(owner, true, "overdue"));
        assertEquals(Map.of(due.getId(), "OVERDUE"), states(rider, false, "overdue"));
        assertEquals(Map.of(late.getId(), "OVERDUE"), states(rider, true, "overdue"));
        assertEquals(Map.of(active.getId(), "ACTIVE"), states(owner, true, "active"));
        assertEquals(Map.of(cancelled.getId(), "CANCELLED", finished.getId(), "COMPLETED"), states(owner, true, "history"));
        assertEquals("UNSCHEDULED", states(owner, true, "all").get(legacy.getId()));

        var page = service.getRidePage(null, true, owner, 0, 1, "", "overdue");
        assertEquals(2L, page.get("total"));
        assertEquals(2L, page.get("total_pages"));
        assertEquals(1, ((java.util.List<?>) page.get("data")).size());
        var stats = service.getMyStats(owner);
        assertEquals(8L, stats.get("total"));
        assertEquals(2L, stats.get("upcoming"));
        assertEquals(2L, stats.get("overdue"));
        assertEquals(1L, stats.get("active"));
        assertEquals(1L, stats.get("completed"));
        assertEquals("PLANNED", rides.findById(due.getId()).orElseThrow().getStatus());
        assertEquals("ACTIVE", rides.findById(active.getId()).orElseThrow().getStatus());
    }

    @Test
    void preservesAssignedIdAndUpdatesTheExistingRideAfterReload() {
        UUID id = UUID.randomUUID();
        Ride newRide = Ride.builder().id(id).creatorId(UUID.randomUUID())
                .title("Route to the coast").build();

        assertEquals(id, rides.saveAndFlush(newRide).getId());
        entityManager.clear();

        Ride reloaded = rides.findById(id).orElseThrow();
        entityManager.detach(reloaded);
        reloaded.setTitle("Revised coast route");
        rides.saveAndFlush(reloaded);
        entityManager.clear();

        assertEquals("Revised coast route", rides.findById(id).orElseThrow().getTitle());
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void publishedWaypointsReloadWithSelectedNamesAndCoordinates() {
        UUID owner = UUID.randomUUID();
        var selected = List.of(
                new RideDto.WaypointRequest(0, "Kollam, Kerala, India", 8.8932, 76.5864, false),
                new RideDto.WaypointRequest(1, "Breakfast checkpoint", 9.9561234, 76.3407891, true),
                new RideDto.WaypointRequest(2, "Cochin International Airport, Nedumbassery", 10.1522, 76.4019, false));
        var request = new RideDto.CreateRideRequest("Ride to Kochi International Airport", "",
                "PRIVATE", selected.getFirst().getLocationName(), selected.getLast().getLocationName(),
                "motorcycle", null, null, selected);
        request.setDepartureMode("IMMEDIATE");
        when(graphHopper.calculateRoute(anyList())).thenReturn(new GraphHopperClient.RouteCalculationResult(190, 240));

        var published = service.createRide(owner, request);
        try {
            // Creation committed independently. The detail lookup opens a fresh transaction.
            var reloaded = service.getRideById(published.getId(), owner);
            assertEquals(published.getId(), reloaded.getId());
            assertEquals(selected.getFirst().getLocationName(), reloaded.getStartLocationName());
            assertEquals(selected.getLast().getLocationName(), reloaded.getEndLocationName());
            assertEquals(selected.size(), reloaded.getWaypoints().size());
            for (int index = 0; index < selected.size(); index++) {
                var input = selected.get(index);
                var saved = reloaded.getWaypoints().get(index);
                assertEquals(input.getSequenceOrder(), saved.getSequenceOrder());
                assertEquals(input.getLocationName(), saved.getLocationName());
                assertEquals(input.getLatitude(), saved.getLatitude());
                assertEquals(input.getLongitude(), saved.getLongitude());
                assertEquals(input.getIsStopover(), saved.getIsStopover());
            }
        } finally {
            rides.deleteById(published.getId());
        }
    }

    private Ride plan(UUID owner, String name, String status, String time, boolean immediate) {
        Ride ride = Ride.builder().creatorId(owner).title(name).privacy("PUBLIC").status(status)
                .scheduledAt(time == null ? null : ZonedDateTime.parse(time)).build();
        ride.setImmediateDeparture(immediate);
        return rides.save(ride);
    }

    private Map<UUID, String> states(UUID viewer, boolean mine, String view) {
        return service.getAllRides(null, mine, viewer, 0, 20, "", view).stream()
                .collect(java.util.stream.Collectors.toMap(r -> r.getId(), r -> r.getScheduleState()));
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
        assertTrue(statistics.getPrepareStatementCount()<=3,"Page should use ID, waypoint and count batch queries only");
        var second=service.getAllRides(null,false,creator,1,2,"","all");
        var ids=new HashSet<UUID>();first.forEach(r -> ids.add(r.getId()));
        assertEquals(2,second.size());second.forEach(r -> assertFalse(ids.contains(r.getId())));
        assertTrue(service.getAllRides(null,false,creator,2,2,"","all").isEmpty());
        assertEquals(5L,service.getMyStats(creator).get("total"));
        var publicPage = service.getRidePage(null, false, creator, 10, 2, "", "all");
        assertEquals(4L, publicPage.get("total"));
        assertEquals(2L, publicPage.get("total_pages"));
        assertTrue(((java.util.List<?>) publicPage.get("data")).isEmpty());
        assertEquals(5L, service.getRidePage(null, true, creator, 0, 2, "", "all").get("total"));
        assertEquals(0L, service.getRidePage(null, false, creator, 0, 2, "ride 4", "all").get("total"));
        assertEquals(0L, service.getRidePage(null, false, creator, 0, 2, "", "history").get("total"));
        UUID rider = UUID.randomUUID();
        participants.save(com.ridersync.rides.domain.RideParticipant.builder().rideId(first.get(0).getId()).userId(rider).role("RIDER").status("ACCEPTED").build());
        participants.save(com.ridersync.rides.domain.RideParticipant.builder().rideId(first.get(1).getId()).userId(rider).role("RIDER").status("INVITED").build());
        entityManager.flush();
        assertEquals(java.util.List.of(first.get(0).getId()), service.getRidePage(null, false, rider, 0, 2, "", "all").get("joined_ids"));
    }
}
