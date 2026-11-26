package com.ridersync.rides;

import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.dto.RideDto;
import java.util.List;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.service.RideService;
import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.service.JspritOptimizerService;
import org.junit.jupiter.api.BeforeEach;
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
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import com.ridersync.rides.service.RideFieldException;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.anyList;
import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest(properties = {"spring.jpa.hibernate.ddl-auto=validate", "spring.jpa.properties.hibernate.generate_statistics=true"})
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
@Import({RideService.class, com.ridersync.rides.service.RideDraftService.class})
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
    @Autowired com.ridersync.rides.service.RideDraftService drafts;
    @MockitoBean GraphHopperClient graphHopper;
    @MockitoBean RideEventPublisher publisher;
    @MockitoBean JspritOptimizerService optimizer;
    @MockitoBean AuthServiceClient auth;
    @MockitoBean Clock clock;
    @Autowired JdbcTemplate jdbc;

    private static final ZonedDateTime MIDNIGHT = ZonedDateTime.parse("2026-11-20T00:00:00+05:30");

    @BeforeEach
    void fixedClock() {
        when(clock.instant()).thenReturn(MIDNIGHT.toInstant());
        when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    }

    @Test void publishesDraftAtomicallyAndReplaysLostResponseAfterDepartureWithoutTouchingNextDraft() {
        UUID owner = UUID.randomUUID(), key = UUID.randomUUID();
        var editor = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode().put("title","First");
        drafts.save(owner,0L,editor);
        var ride = request();
        ride.setScheduledAt(MIDNIGHT);
        when(clock.instant()).thenReturn(MIDNIGHT.minusMinutes(1).toInstant());
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> route());
        var published = service.createRide(owner,ride,1L,key);
        assertNull(drafts.get(owner).draft());
        drafts.save(owner,2L,editor.put("title","Next"));
        when(clock.instant()).thenReturn(MIDNIGHT.plusMinutes(1).toInstant());
        assertEquals(published.getId(),service.createRide(owner,ride,1L,key).getId());
        assertEquals("Next",drafts.get(owner).draft().get("title").asText());
        assertThrows(org.springframework.web.server.ResponseStatusException.class,() -> service.createRide(owner,ride,3L,key));
        verify(graphHopper,times(1)).calculateRoute(anyList());
        verify(publisher,times(1)).publishRideCreated(any(),eq(owner),anyString());
    }

    @Test void historicalDraftReceiptsBindOnePayloadAndKeepCrossVersionReplaySafe() throws Exception {
        UUID owner = UUID.randomUUID(), key = UUID.randomUUID();
        var editor = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode().put("title", "Ride");
        drafts.save(owner, 0L, editor);
        var original = request();
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> route());
        var published = service.createRide(owner, original, 1L, key);
        jdbc.update("delete from rides_schema.ride_publication_receipts where ride_id=?", published.getId());
        var backfill = new org.springframework.core.io.ClassPathResource("db/migration/V51__retain_existing_draft_publication_keys.sql");
        new org.springframework.jdbc.datasource.init.ResourceDatabasePopulator(backfill).execute(jdbc.getDataSource());
        assertEquals(org.springframework.http.HttpStatus.CONFLICT,
                assertThrows(org.springframework.web.server.ResponseStatusException.class,
                        () -> service.createRide(owner, original, key, 2L, key)).getStatusCode());
        assertEquals(published.getId(), service.createRide(owner, original, key, 1L, key).getId());
        original.setTitle("Changed");
        assertEquals(org.springframework.http.HttpStatus.CONFLICT,
                assertThrows(org.springframework.web.server.ResponseStatusException.class,
                        () -> service.createRide(owner, original, 1L, key)).getStatusCode());
        verify(graphHopper, times(1)).calculateRoute(anyList());
    }

    @Test void concurrentDraftEditDuringRoutingConflictsWithoutCreatingRideOrNotification() {
        UUID owner = UUID.randomUUID(), key = UUID.randomUUID();
        var editor = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode().put("title","First");
        drafts.save(owner,0L,editor);
        long before = rides.count();
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> {
            drafts.save(owner,1L,editor.put("title","Edited on mobile"));
            return route();
        });
        var problem = assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> service.createRide(owner,request(),1L,key));
        assertEquals(org.springframework.http.HttpStatus.CONFLICT,problem.getStatusCode());
        assertEquals(before,rides.count());
        assertEquals(2L,drafts.get(owner).revision());
        verifyNoInteractions(publisher);
    }

    @Test void rejectsPastOrAmbiguousSchedulesBeforeRouting() {
        when(clock.instant()).thenReturn(MIDNIGHT.toInstant());
        var req = request();
        req.setDepartureMode("SCHEDULED");
        for (var departure : java.util.List.of(MIDNIGHT.minusDays(1), MIDNIGHT.minusSeconds(1), MIDNIGHT)) {
            req.setScheduledAt(departure.withZoneSameInstant(java.time.ZoneOffset.UTC));
            assertEquals("scheduled_at", assertThrows(RideFieldException.class,
                    () -> service.createRide(UUID.randomUUID(), req)).getField());
        }
        req.setScheduledAt(null);
        assertEquals("scheduled_at", assertThrows(RideFieldException.class,
                () -> service.createRide(UUID.randomUUID(), req)).getField());
        req.setDepartureMode("IMMEDIATE");
        req.setScheduledAt(MIDNIGHT.plusMinutes(1));
        assertEquals("scheduled_at", assertThrows(RideFieldException.class,
                () -> service.createRide(UUID.randomUUID(), req)).getField());
        req.setDepartureMode("INVALID");
        assertEquals("departure_mode", assertThrows(RideFieldException.class,
                () -> service.createRide(UUID.randomUUID(), req)).getField());
        req.setDepartureMode(null);
        req.setScheduledAt(MIDNIGHT.minusMinutes(1));
        assertEquals("scheduled_at", assertThrows(RideFieldException.class,
                () -> service.createRide(UUID.randomUUID(), req)).getField());
        verifyNoInteractions(graphHopper, publisher);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {false, true})
    void retrySeeingExpiredDepartureOrRoutingFailureWaitsForInFlightCommit(boolean routingOutage) throws Exception {
        UUID actor = UUID.randomUUID(), key = UUID.randomUUID();
        var req = request();
        req.setScheduledAt(MIDNIGHT);
        var now = new java.util.concurrent.atomic.AtomicReference<>(MIDNIGHT.minusMinutes(1).toInstant());
        when(clock.instant()).thenAnswer(call -> now.get());

        var firstAtCommit = new java.util.concurrent.CountDownLatch(1);
        var releaseCommit = new java.util.concurrent.CountDownLatch(1);
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> {
            if (routingOutage && firstAtCommit.getCount() == 0) {
                throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE);
            }
            return route();
        });
        doAnswer(call -> {
            firstAtCommit.countDown();
            assertTrue(releaseCommit.await(10, java.util.concurrent.TimeUnit.SECONDS));
            return null;
        }).when(publisher).publishRideCreated(any(), eq(actor), anyString());
        var first = java.util.concurrent.CompletableFuture.supplyAsync(() -> service.createRide(actor, req, key, null, null));
        try {
            assertTrue(firstAtCommit.await(5, java.util.concurrent.TimeUnit.SECONDS));
            if (!routingOutage) now.set(MIDNIGHT.plusMinutes(1).toInstant());
            var retry = java.util.concurrent.CompletableFuture.supplyAsync(() -> service.createRide(actor, req, key, null, null));
            org.awaitility.Awaitility.await().atMost(java.time.Duration.ofSeconds(5)).until(() ->
                    jdbc.queryForObject("select exists(select 1 from pg_locks where locktype='advisory' and not granted)", Boolean.class));
            releaseCommit.countDown();
            assertEquals(first.get(5, java.util.concurrent.TimeUnit.SECONDS).getId(),
                    retry.get(5, java.util.concurrent.TimeUnit.SECONDS).getId());
            assertEquals(1, jdbc.queryForObject("select count(*) from rides_schema.rides where creator_id=?", Integer.class, actor));
            verify(publisher, times(1)).publishRideCreated(any(), eq(actor), anyString());
        } finally {
            releaseCommit.countDown();
        }
    }

    @Test void departureReachedWhilePublishingRollsBackRouteAndMembership() {
        UUID actor = UUID.randomUUID(), key = UUID.randomUUID();
        var req = request();
        req.setDepartureMode("SCHEDULED");
        req.setScheduledAt(MIDNIGHT);
        Instant departure = MIDNIGHT.toInstant();
        when(clock.instant()).thenReturn(departure.minusSeconds(1), departure);
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> route());
        long before = rides.count();
        long participantsBefore = jdbc.queryForObject("select count(*) from rides_schema.ride_participants", Long.class);
        long stopsBefore = jdbc.queryForObject("select count(*) from rides_schema.waypoints", Long.class);
        assertEquals("scheduled_at", assertThrows(RideFieldException.class,
                () -> service.createRide(actor, req, key, null, null)).getField());
        assertEquals(before, rides.count());
        assertEquals(participantsBefore, jdbc.queryForObject("select count(*) from rides_schema.ride_participants", Long.class));
        assertEquals(stopsBefore, jdbc.queryForObject("select count(*) from rides_schema.waypoints", Long.class));
        verifyNoInteractions(publisher);
        assertEquals(0, jdbc.queryForObject("select count(*) from rides_schema.ride_publication_receipts where intent_hash=sha256(convert_to(?, 'UTF8'))", Integer.class, actor + "/" + key));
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
        assertEquals("scheduled_at", assertThrows(RideFieldException.class,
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
    @Test void leaderAndMembersSeeTheSameOrderedVisitsUsedForRouting() {
        UUID owner = UUID.randomUUID(), member = UUID.randomUUID();
        var request = request();
        // Visiting the same meeting point on the way back is a distinct stop.
        var start = new RideDto.WaypointRequest(5, "Meeting point", 9.0, 76.0, false);
        var cafe = new RideDto.WaypointRequest(12, "Cafe", 9.5, 76.5, true);
        var finish = new RideDto.WaypointRequest(37, "Meeting point", 9.0, 76.0, false);
        request.setWaypoints(List.of(finish, start, cafe));
        var routed = new java.util.ArrayList<List<String>>();
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> {
            List<RideDto.WaypointRequest> points = call.getArgument(0);
            routed.add(points.stream().map(RideDto.WaypointRequest::getLocationName).toList());
            for (int i = 0; i < points.size(); i++) assertEquals(i, points.get(i).getSequenceOrder());
            return route();
        });

        var saved = service.createRide(owner, request);
        var visits = List.of("Meeting point", "Cafe", "Meeting point");
        assertEquals(visits, routed.getFirst());
        assertItinerary(visits, saved.getWaypoints());
        assertItinerary(visits, service.getRideByJoinCode(saved.getJoinCode()).getWaypoints());
        service.joinRideByCode(saved.getJoinCode(), member);
        assertItinerary(visits, service.getRideById(saved.getId(), member).getWaypoints());

        var pier = new RideDto.WaypointRequest(11, "Pier", 9.25, 76.25, true);
        request.setWaypoints(List.of(cafe, finish, pier, start));
        service.updateRide(saved.getId(), owner, request);
        assertItinerary(List.of("Meeting point", "Pier", "Cafe", "Meeting point"),
                service.getRideById(saved.getId(), member).getWaypoints());
        cafe.setSequenceOrder(7);
        service.updateRide(saved.getId(), owner, request);
        assertItinerary(List.of("Meeting point", "Cafe", "Pier", "Meeting point"),
                service.getRideById(saved.getId(), member).getWaypoints());

        request.setWaypoints(List.of(finish, pier, start));
        service.updateRide(saved.getId(), owner, request);
        assertEquals(List.of("Meeting point", "Pier", "Meeting point"), routed.getLast());
        assertItinerary(routed.getLast(), service.getRideById(saved.getId(), member).getWaypoints());
    }

    @Test void stopPlansFollowEachVisitAcrossSharedEditsAndCanBeCleared() throws Exception {
        UUID owner = UUID.randomUUID();
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> route());
        var request = request();
        var first = new RideDto.WaypointRequest(1, "Same cafe", 9.5, 76.5, true);
        var second = first.atPosition(2);
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        first.readStopPlan(json.readTree("{\"kind\":\"FUEL\",\"dwell_minutes\":0}"));
        second.readStopPlan(json.readTree("{\"kind\":\"MEAL\",\"dwell_minutes\":45,\"facilities\":\"  Cafe and toilets  \"}"));
        var start = request.getWaypoints().getFirst();
        var end = request.getWaypoints().getLast().atPosition(3);
        request.setWaypoints(List.of(start, first, second, end));
        var ride = service.createRide(owner, request);
        var preview = service.getRideByJoinCode(ride.getJoinCode()).getWaypoints();
        assertNull(preview.getFirst().getStopPlan());
        assertEquals("Cafe and toilets", preview.get(2).getStopPlan().facilities());

        var moveSecond = new RideDto.WaypointRequest(1, "Renamed lunch", 9.5, 76.5, true);
        moveSecond.setId(preview.get(2).getId());
        var firstLegacy = new RideDto.WaypointRequest(2, "Same cafe", 9.5, 76.5, true);
        request.setWaypoints(List.of(start, moveSecond, firstLegacy, end));
        var updated = service.updateRide(ride.getId(), owner, request);
        assertEquals("MEAL", updated.getWaypoints().get(1).getStopPlan().kind());
        assertEquals(0, updated.getWaypoints().get(2).getStopPlan().dwellMinutes());
        moveSecond.setId(updated.getWaypoints().get(1).getId());
        moveSecond.readStopPlan(json.nullNode());
        service.updateRide(ride.getId(), owner, request);
        var reloaded = service.getRideByJoinCode(ride.getJoinCode()).getWaypoints();
        assertNull(reloaded.get(1).getStopPlan());
        assertEquals("FUEL", reloaded.get(2).getStopPlan().kind());

        moveSecond.setId(UUID.randomUUID());
        assertEquals("waypoints.id", assertThrows(RideFieldException.class,
                () -> service.updateRide(ride.getId(), owner, request)).getField());
    }

    private void assertItinerary(List<String> names, List<RideDto.WaypointResponse> stops) {
        assertEquals(names, stops.stream().map(RideDto.WaypointResponse::getLocationName).toList());
        assertEquals(stops.size(), stops.stream().map(RideDto.WaypointResponse::getId).distinct().count());
        for (int i = 0; i < stops.size(); i++) assertEquals(i, stops.get(i).getSequenceOrder());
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
        modified.setEndLocationName("Custom finish");
        var updated=service.updateRide(created.getId(),owner,modified);
        assertEquals("Updated title",updated.getTitle()); assertEquals(3,updated.getWaypoints().size());
        when(optimizer.optimizeWaypoints(anyList())).thenAnswer(call -> call.getArgument(0));
        assertEquals("Custom finish", service.optimizeRideWaypoints(created.getId(), owner).getEndLocationName());
        org.mockito.Mockito.when(optimizer.optimizeWaypoints(org.mockito.ArgumentMatchers.anyList())).thenAnswer(call -> {
            assertFalse(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive());
            java.util.List<Waypoint> stops=call.getArgument(0);
            return List.of(stops.get(0),stops.get(2),stops.get(1));
        });
        when(graphHopper.calculateRoute(anyList())).thenAnswer(call -> {
            List<RideDto.WaypointRequest> route = call.getArgument(0);
            assertEquals(List.of("Start", "End", "Middle"), route.stream().map(RideDto.WaypointRequest::getLocationName).toList());
            assertEquals(List.of(0, 1, 2), route.stream().map(RideDto.WaypointRequest::getSequenceOrder).toList());
            assertTrue(route.getLast().getIsStopover());
            return route();
        });
        var optimized=service.optimizeRideWaypoints(created.getId(),owner);
        assertEquals("Middle", service.getRideByJoinCode(created.getJoinCode()).getEndLocationName());
        assertItinerary(List.of("Start", "End", "Middle"), optimized.getWaypoints());
        assertItinerary(List.of("Start", "End", "Middle"), service.getRideById(created.getId(), owner).getWaypoints());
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
