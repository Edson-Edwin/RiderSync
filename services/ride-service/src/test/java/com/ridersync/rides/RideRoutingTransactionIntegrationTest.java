package com.ridersync.rides;

import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.service.RideService;
import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.service.JspritOptimizerService;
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
import java.time.Clock;
import java.time.Instant;
import java.time.ZonedDateTime;
import com.ridersync.rides.service.RideDepartureException;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.anyList;
import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest(properties = {"spring.jpa.hibernate.ddl-auto=validate", "spring.jpa.properties.hibernate.generate_statistics=true"})
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
@Import(RideService.class)
@Testcontainers
@org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
class RideRoutingTransactionIntegrationTest {
    @Container static PostgreSQLContainer<?> postgres=new PostgreSQLContainer<>("postgres:15-alpine");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",postgres::getJdbcUrl);
        registry.add("spring.datasource.username",postgres::getUsername);
        registry.add("spring.datasource.password",postgres::getPassword);
    }
    @Autowired RideRepository rides;
    @Autowired RideService service;
    @MockBean GraphHopperClient graphHopper;
    @MockBean RideEventPublisher publisher;
    @MockBean JspritOptimizerService optimizer;
    @MockBean AuthServiceClient auth;
    @MockBean Clock clock;
    @Autowired JdbcTemplate jdbc;

    private static final ZonedDateTime MIDNIGHT = ZonedDateTime.parse("2026-11-20T00:00:00+05:30");

    @Test void rejectsPastOrAmbiguousSchedulesBeforeRouting() {
        when(clock.instant()).thenReturn(MIDNIGHT.toInstant());
        var req = request();
        req.setDepartureMode("SCHEDULED");
        for (var departure : java.util.List.of(MIDNIGHT.minusDays(1), MIDNIGHT.minusSeconds(1), MIDNIGHT)) {
            req.setScheduledAt(departure.withZoneSameInstant(java.time.ZoneOffset.UTC));
            assertEquals("scheduled_at", assertThrows(RideDepartureException.class,
                    () -> service.createRide(UUID.randomUUID(), req)).getField());
        }
        req.setScheduledAt(null);
        assertEquals("scheduled_at", assertThrows(RideDepartureException.class,
                () -> service.createRide(UUID.randomUUID(), req)).getField());
        req.setDepartureMode("IMMEDIATE");
        req.setScheduledAt(MIDNIGHT.plusMinutes(1));
        assertEquals("scheduled_at", assertThrows(RideDepartureException.class,
                () -> service.createRide(UUID.randomUUID(), req)).getField());
        req.setDepartureMode("INVALID");
        assertEquals("departure_mode", assertThrows(RideDepartureException.class,
                () -> service.createRide(UUID.randomUUID(), req)).getField());
        req.setDepartureMode(null);
        req.setScheduledAt(MIDNIGHT.minusMinutes(1));
        assertEquals("scheduled_at", assertThrows(RideDepartureException.class,
                () -> service.createRide(UUID.randomUUID(), req)).getField());
        verifyNoInteractions(graphHopper, publisher);
    }

    @Test void departureReachedWhilePublishingRollsBackRouteAndMembership() {
        var req = request();
        req.setDepartureMode("SCHEDULED");
        req.setScheduledAt(MIDNIGHT);
        Instant departure = MIDNIGHT.toInstant();
        when(clock.instant()).thenReturn(departure.minusSeconds(1), departure);
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> route());
        long before = rides.count();
        long participantsBefore = jdbc.queryForObject("select count(*) from rides_schema.ride_participants", Long.class);
        long stopsBefore = jdbc.queryForObject("select count(*) from rides_schema.waypoints", Long.class);
        assertEquals("scheduled_at", assertThrows(RideDepartureException.class,
                () -> service.createRide(UUID.randomUUID(), req)).getField());
        assertEquals(before, rides.count());
        assertEquals(participantsBefore, jdbc.queryForObject("select count(*) from rides_schema.ride_participants", Long.class));
        assertEquals(stopsBefore, jdbc.queryForObject("select count(*) from rides_schema.waypoints", Long.class));
        verifyNoInteractions(publisher);
    }

    @Test void immediateAndLegacyUnscheduledRidesRetainTheirMeaningOnReload() {
        UUID owner = UUID.randomUUID();
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> route());
        var legacy = service.createRide(owner, request());
        assertNull(service.getRideById(legacy.getId(), owner).getDepartureMode());

        var req = request();
        req.setDepartureMode("IMMEDIATE");
        var immediate = service.createRide(owner, req);
        var saved = service.getRideById(immediate.getId(), owner);
        assertEquals("IMMEDIATE", saved.getDepartureMode());
        assertEquals("PLANNED", saved.getStatus());
        assertNull(saved.getScheduledAt());
        assertEquals("IMMEDIATE", service.updateRide(saved.getId(), owner, request()).getDepartureMode());
        assertEquals("ACTIVE", service.startRide(saved.getId(), owner).getStatus());
    }

    @Test void permitsFutureInstantsAcrossMidnightAndPreservesHistoricalDeparturesOnRouteEdits() {
        UUID owner = UUID.randomUUID();
        when(clock.instant()).thenReturn(MIDNIGHT.toInstant().minus(1, java.time.temporal.ChronoUnit.MICROS));
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> route());
        var req = request();
        req.setScheduledAt(MIDNIGHT);
        var created = service.createRide(owner, req);
        var saved = service.getRideById(created.getId(), owner);
        assertEquals("SCHEDULED", saved.getDepartureMode());
        assertEquals(MIDNIGHT.toInstant(), saved.getScheduledAt().toInstant());

        when(clock.instant()).thenReturn(MIDNIGHT.plusHours(1).toInstant());
        var routeOnly = service.updateRide(saved.getId(), owner, request());
        assertEquals(MIDNIGHT.toInstant(), routeOnly.getScheduledAt().toInstant());
        req.setTitle("Updated route note");
        req.setScheduledAt(MIDNIGHT.withZoneSameInstant(java.time.ZoneOffset.UTC));
        assertEquals("Updated route note", service.updateRide(saved.getId(), owner, req).getTitle());
        req.setScheduledAt(MIDNIGHT.minusMinutes(5));
        assertEquals("scheduled_at", assertThrows(RideDepartureException.class,
                () -> service.updateRide(saved.getId(), owner, req)).getField());
        assertEquals(MIDNIGHT.toInstant(), service.getRideById(saved.getId(), owner).getScheduledAt().toInstant());
        req.setScheduledAt(null);
        assertNull(service.updateRide(saved.getId(), owner, req).getDepartureMode());
    }

    private com.ridersync.rides.dto.RideDto.CreateRideRequest request() {
        var request = new com.ridersync.rides.dto.RideDto.CreateRideRequest();
        request.setTitle("Accurate ride"); request.setPrivacy("PRIVATE");
        request.setWaypoints(java.util.List.of(
            new com.ridersync.rides.dto.RideDto.WaypointRequest(0,"Start",9.123456789012,76.123456789012,false),
            new com.ridersync.rides.dto.RideDto.WaypointRequest(1,"Middle",9.5,76.5,true),
            new com.ridersync.rides.dto.RideDto.WaypointRequest(2,"End",10.0,77.0,false)));
        return request;
    }
    private GraphHopperClient.RouteCalculationResult route() {
        assertFalse(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive(),"Provider calls must release the database transaction");
        return new GraphHopperClient.RouteCalculationResult(120,180);
    }
    @Test void routingAndOptimizationRunOutsideTransactionsAndPersistAllStopsAtomically() {
        UUID owner=UUID.randomUUID();
        org.mockito.Mockito.when(graphHopper.calculateRoute(org.mockito.ArgumentMatchers.anyList())).thenAnswer(call -> route());
        org.mockito.Mockito.doAnswer(call -> {
            assertTrue(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive(),"Ride and durable outbox event must share a transaction");
            return null;
        }).when(publisher).publishRideCreated(org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.any());
        var created=service.createRide(owner,request());
        assertEquals(3,created.getWaypoints().size());
        assertEquals(9.123456789012,created.getWaypoints().get(0).getLatitude());
        var modified=request(); modified.setTitle("Updated title");
        var updated=service.updateRide(created.getId(),owner,modified);
        assertEquals("Updated title",updated.getTitle()); assertEquals(3,updated.getWaypoints().size());
        org.mockito.Mockito.when(optimizer.optimizeWaypoints(org.mockito.ArgumentMatchers.anyList())).thenAnswer(call -> {
            assertFalse(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive());
            java.util.List<Waypoint> stops=call.getArgument(0);
            var reordered=java.util.List.of(stops.get(0),stops.get(2),stops.get(1));
            for(int i=0;i<reordered.size();i++)reordered.get(i).setSequenceOrder(i+1);
            return reordered;
        });
        var optimized=service.optimizeRideWaypoints(created.getId(),owner);
        assertEquals(java.util.List.of("Start","End","Middle"),optimized.getWaypoints().stream().map(w -> w.getLocationName()).toList());
        assertEquals(3,rides.findByIdWithWaypoints(created.getId()).orElseThrow().getWaypoints().size());
    }
    @Test void aSlowProviderCannotOverwriteARideEditedDuringCalculation() throws Exception {
        UUID owner=UUID.randomUUID();
        org.mockito.Mockito.when(graphHopper.calculateRoute(org.mockito.ArgumentMatchers.anyList())).thenAnswer(call -> route());
        UUID id=service.createRide(owner,request()).getId();
        var entered=new java.util.concurrent.CountDownLatch(1); var release=new java.util.concurrent.CountDownLatch(1);
        org.mockito.Mockito.when(graphHopper.calculateRoute(org.mockito.ArgumentMatchers.anyList())).thenAnswer(call -> {
            route(); entered.countDown(); assertTrue(release.await(5,java.util.concurrent.TimeUnit.SECONDS));
            return new GraphHopperClient.RouteCalculationResult(500,600);
        });
        try(var pool=java.util.concurrent.Executors.newSingleThreadExecutor()) {
            var pending=pool.submit(() -> service.updateRide(id,owner,request()));
            assertTrue(entered.await(5,java.util.concurrent.TimeUnit.SECONDS));
            try {
                var concurrent=rides.findById(id).orElseThrow(); concurrent.setTitle("Concurrent edit"); rides.saveAndFlush(concurrent);
            } finally { release.countDown(); }
            var failure=assertThrows(java.util.concurrent.ExecutionException.class,() -> pending.get(5,java.util.concurrent.TimeUnit.SECONDS));
            assertEquals(409,((org.springframework.web.server.ResponseStatusException)failure.getCause()).getStatusCode().value());
        } finally { release.countDown(); }
        assertEquals("Concurrent edit",rides.findById(id).orElseThrow().getTitle());
        assertEquals(120,rides.findById(id).orElseThrow().getTotalDistanceKm());
        assertThrows(org.springframework.web.server.ResponseStatusException.class,() -> service.updateRide(id,UUID.randomUUID(),request()));
    }
}
