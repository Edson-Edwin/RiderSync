package com.ridersync.rides;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.Waypoint;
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
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.util.UUID;
import java.util.HashSet;
import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest(properties = {"spring.jpa.hibernate.ddl-auto=validate", "spring.jpa.properties.hibernate.generate_statistics=true"})
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
@Import({RideService.class, com.ridersync.rides.service.RideDraftService.class})
@Testcontainers
class RidePaginationIntegrationTest {
    @Container static PostgreSQLContainer<?> postgres=new PostgreSQLContainer<>("postgres:15-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",postgres::getJdbcUrl);
        registry.add("spring.datasource.username",postgres::getUsername);
        registry.add("spring.datasource.password",postgres::getPassword);
    }
    @Autowired RideRepository rides;
    @Autowired com.ridersync.rides.repository.RideParticipantRepository participants;
    @Autowired RideService service;
    @Autowired EntityManager entityManager;
    @MockBean GraphHopperClient graphHopper;
    @MockBean RideEventPublisher publisher;
    @MockBean JspritOptimizerService optimizer;
    @MockBean AuthServiceClient auth;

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
