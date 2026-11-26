package com.ridersync.rides.service;

import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideLocationSnapshot;
import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.repository.RideLocationSnapshotRepository;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.repository.WaypointRepository;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
@SuppressWarnings("null")
public class RideService {

    private final RidePublication publication;
    private final RideLifecycle lifecycle;
    private final RideMembership membership;
    private final RideAccess access;
    private final RideViews views;
    private final RidePlanRules rules;
    private final Clock clock;
    private final RideRepository rideRepository;
    private final WaypointRepository waypointRepository;
    private final RideParticipantRepository participantRepository;
    private final RideLocationSnapshotRepository locationSnapshotRepository;
    private final GraphHopperClient graphHopperClient;
    private final RideEventPublisher eventPublisher;
    private final JspritOptimizerService optimizerService;
    private final TransactionTemplate readTransactions;
    private final TransactionTemplate writeTransactions;

    public RideService(
            RideRepository rideRepository,
            WaypointRepository waypointRepository,
            RideParticipantRepository participantRepository,
            RideLocationSnapshotRepository locationSnapshotRepository,
            GraphHopperClient graphHopperClient,
            RideEventPublisher eventPublisher,
            JspritOptimizerService optimizerService,
            AuthServiceClient authServiceClient,
            PlatformTransactionManager transactionManager,
            Clock clock,
            RideDraftService drafts,
            JdbcTemplate jdbc) {
        this.clock = clock;
        this.rideRepository = rideRepository;
        this.waypointRepository = waypointRepository;
        this.participantRepository = participantRepository;
        this.locationSnapshotRepository = locationSnapshotRepository;
        this.graphHopperClient = graphHopperClient;
        this.eventPublisher = eventPublisher;
        this.optimizerService = optimizerService;
        this.readTransactions = new TransactionTemplate(transactionManager);
        this.readTransactions.setReadOnly(true);
        this.writeTransactions = new TransactionTemplate(transactionManager);
        this.views = new RideViews(participantRepository, clock);
        this.access = new RideAccess(participantRepository);
        this.rules = new RidePlanRules(clock, rideRepository);
        this.publication = new RidePublication(rideRepository, waypointRepository, participantRepository,
                graphHopperClient, eventPublisher, clock, writeTransactions, jdbc, views, rules, drafts);
        this.membership = new RideMembership(rideRepository, participantRepository, locationSnapshotRepository,
                eventPublisher, authServiceClient, access, views, clock);
        this.lifecycle = new RideLifecycle(rideRepository, participantRepository, access, views);
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RideDto.RideResponse createRide(UUID creatorId, RideDto.CreateRideRequest request, UUID key, Long draftRevision, UUID draftRequestId) {
        return publication.publish(creatorId, request, key, draftRevision, draftRequestId);
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RideDto.RideResponse createRide(UUID creatorId, RideDto.CreateRideRequest request) {
        return publication.publish(creatorId, request, null, null, null);
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RideDto.RideResponse createRide(UUID creatorId, RideDto.CreateRideRequest request, Long draftRevision, UUID draftRequestId) {
        return publication.publish(creatorId, request, null, draftRevision, draftRequestId);
    }

    // Keep visibility checks and the subsequent waypoint fetch in the same database snapshot.
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<RideDto.RideResponse> getAllRides(String status, Boolean mineOnly, UUID userId) {
        return getAllRides(status, mineOnly, userId, 0, 50, "", "all");
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<RideDto.RideResponse> getAllRides(String status, Boolean mineOnly, UUID userId, int page, int limit, String search, String view) {
        return getVisibleRides(status, mineOnly, userId, page, limit, search, view, views.scheduleClock());
    }

    private List<RideDto.RideResponse> getVisibleRides(String status, Boolean mineOnly, UUID userId, int page,
            int limit, String search, String view, ZonedDateTime asOf) {
        boolean mine = Boolean.TRUE.equals(mineOnly);
        if (mine && userId == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        if (page < 0 || page > 100000 || limit < 1 || limit > 100 || search.length() > 200
                || !List.of("all", "upcoming", "overdue", "active", "history").contains(view)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid pagination or filters");
        }
        List<UUID> ids = rideRepository.findVisibleRideIds(status == null || status.isBlank() ? null : status,
                mine, userId, search.toLowerCase(java.util.Locale.ROOT), view, asOf, org.springframework.data.domain.PageRequest.of(page,limit));
        if (ids.isEmpty()) return List.of();
        Map<UUID,Ride> rides = rideRepository.findAllWithWaypoints(ids).stream().collect(Collectors.toMap(Ride::getId, r -> r));
        Map<UUID,Long> counts = rideRepository.countParticipantsByRideIds(ids).stream().collect(Collectors.toMap(row -> (UUID)row[0], row -> ((Number)row[1]).longValue()));
        return ids.stream().filter(rides::containsKey)
                .map(id -> views.mapToRideResponse(rides.get(id), userId, counts.getOrDefault(id,0L), asOf)).toList();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String,Object> getRidePage(String status, Boolean mineOnly, UUID userId, int page, int limit, String search, String view) {
        ZonedDateTime asOf = views.scheduleClock();
        var data = getVisibleRides(status, mineOnly, userId, page, limit, search, view, asOf);
        long total = rideRepository.countVisibleRides(status == null || status.isBlank() ? null : status,
                Boolean.TRUE.equals(mineOnly), userId, search.toLowerCase(java.util.Locale.ROOT), view, asOf);
        var ids = data.stream().map(RideDto.RideResponse::getId).toList();
        var joined = userId == null || ids.isEmpty() ? List.<UUID>of() : participantRepository.findAcceptedRideIds(userId, ids);
        return Map.of("data", data, "total", total, "total_pages", (total + limit - 1) / limit, "joined_ids", joined);
    }

    @Transactional(readOnly = true)
    public Map<String,Object> getMyStats(UUID userId) {
        if (userId == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        var stats = rideRepository.aggregateUserRides(userId, views.scheduleClock());
        return Map.of("total", stats.getTotal(), "completed", stats.getCompleted(), "upcoming", stats.getUpcoming(),
                "overdue", stats.getOverdue(), "active", stats.getActive(),
                "total_distance_km", stats.getDistanceKm(), "total_duration_min", stats.getDurationMin());
    }

    @Transactional(readOnly = true)
    public RideDto.RideResponse getRideById(UUID rideId, UUID userId) {
        // Use JOIN FETCH to load waypoints in a single query (avoids LazyInitializationException)
        Ride ride = rideRepository.findByIdWithWaypoints(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!"PUBLIC".equals(ride.getPrivacy())) {
            if (userId == null) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required to view private rides");
            }
            if (!RideAccess.isCreator(ride, userId) && !isRideMember(rideId, userId)) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only ride members can view this private ride");
            }
        }

        long participantCount = participantRepository.countByRideId(rideId);
        return views.mapToRideResponse(ride, userId, participantCount);
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RideDto.RideResponse updateRide(UUID rideId, UUID userId, RideDto.CreateRideRequest request) {
        if (request.getBriefing() != null) throw new RideFieldException("briefing","Use the briefing editor to update these fields.");
        var snapshot = readRouteSnapshot(rideId, userId, request);
        if (request.getExpectedUpdatedAt() != null && !request.getExpectedUpdatedAt().toInstant().equals(snapshot.revision().toInstant()))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The ride changed on another device. Reload the latest route before saving.");
        var itinerary = rules.orderedWaypoints(request.getWaypoints(), snapshot.waypoints());
        var result = graphHopperClient.calculateRoute(itinerary);
        return writeTransactions.execute(tx -> persistRideUpdate(rideId, userId, snapshot.revision(), request, itinerary, result));
    }

    private RideDto.RideResponse persistRideUpdate(UUID rideId, UUID userId, java.time.ZonedDateTime revision, RideDto.CreateRideRequest request,
            List<RideDto.WaypointRequest> itinerary, GraphHopperClient.RouteCalculationResult routeResult) {
        Ride ride = lockUnchangedRide(rideId, userId, revision);
        var previousPlan = RidePlanSnapshot.capture(ride);
        if (RideAccess.isCreator(ride, userId)) {
            updateRideSettings(ride, request);
        }
        ride.setUpdatedAt(java.time.ZonedDateTime.now());
        ride.setStartLocationName(request.getStartLocationName());
        ride.setEndLocationName(request.getEndLocationName());
        RidePlanRules.recordRoute(ride,routeResult);

        waypointRepository.deleteByRideId(rideId);
        ride.getWaypoints().clear();

        for (RideDto.WaypointRequest wpReq : itinerary) {
            Waypoint wp = Waypoint.builder()
                    .ride(ride)
                    .sequenceOrder(wpReq.getSequenceOrder())
                    .locationName(wpReq.getLocationName())
                    .latitude(wpReq.getLatitude())
                    .longitude(wpReq.getLongitude())
                    .isStopover(Boolean.TRUE.equals(wpReq.getIsStopover()))
                    .build();
            wp.setStopPlan(wpReq.getStopPlan());
            waypointRepository.save(wp);
            ride.getWaypoints().add(wp);
        }

        ride = rideRepository.saveAndFlush(ride);
        announceChanges(ride,userId,previousPlan);
        return views.mapToRideResponse(ride, userId);
    }

    private void announceChanges(Ride ride,UUID user,RidePlanSnapshot previous) {
        if (!List.of("PLANNED","PUBLISHED","ACTIVE").contains(ride.getStatus())) return;
        var diff=previous.changesTo(RidePlanSnapshot.capture(ride));
        if (!diff.isEmpty()) eventPublisher.publishPlanChanged(ride.getId(),user,diff);
    }

    private void updateRideSettings(Ride ride, RideDto.CreateRideRequest request) {
        if (request.getTitle() == null || request.getTitle().isBlank()) {
            throw new RideFieldException("title", "Give the ride a title.");
        }
        boolean planned = "PLANNED".equals(ride.getStatus()) || "PUBLISHED".equals(ride.getStatus());
        rules.validateDeparture(request, ride.getScheduledAt(), planned);
        ride.getBriefing().validateDeparture(request.suppliesDeparture() ? request.getScheduledAt() : ride.getScheduledAt());
        ride.setTitle(request.getTitle());
        ride.setDescription(request.getDescription());
        String privacy = request.getPrivacy();
        if (privacy != null && !privacy.equals(ride.getPrivacy())) {
            ride.setPrivacy(privacy);
            ride.setJoinCode("PRIVATE".equals(privacy) ? rules.generateJoinCode() : null);
        }
        ride.setVehicleProfile(request.getVehicleProfile());
        ride.setImageUrl(request.getImageUrl());
        if (request.suppliesDeparture()) {
            ride.setScheduledAt(request.getScheduledAt());
            // Legacy clients can clear a scheduled time but cannot declare an immediate ride.
            if (request.getDepartureMode() != null || request.getScheduledAt() != null) {
                ride.setImmediateDeparture("IMMEDIATE".equals(request.getDepartureMode()));
            }
        }
    }

    @Transactional
    public RideDto.RideResponse updateBriefing(UUID rideId, UUID user, ZonedDateTime expected, com.fasterxml.jackson.databind.JsonNode patch) {
        Ride ride = rideRepository.findForUpdate(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,"Ride not found"));
        access.ensureOwner(ride,user);
        if (!List.of("PLANNED","PUBLISHED").contains(ride.getStatus())) throw new ResponseStatusException(HttpStatus.CONFLICT,"The ride has already started or ended.");
        if (!ride.getUpdatedAt().toInstant().equals(expected.toInstant())) throw new ResponseStatusException(HttpStatus.CONFLICT,"The ride changed. Refresh the briefing before saving.");
        if (!patch.isObject() || patch.isEmpty()) throw new RideFieldException("briefing","Supply at least one briefing field.");
        var previousPlan = RidePlanSnapshot.capture(ride);
        ride.getBriefing().apply(patch,ride.getScheduledAt(),clock);
        var cap = ride.getBriefing().getParticipantCap();
        if (cap != null && cap < participantRepository.countByRideId(rideId))
            throw new RideFieldException("briefing.participant_cap","The cap must include all currently accepted riders and the owner.");
        rideRepository.saveAndFlush(ride);
        announceChanges(ride,user,previousPlan);
        return views.mapToRideResponse(ride,user);
    }

    @Transactional
    public RideDto.RideResponse updateDeparture(UUID rideId, UUID user, ZonedDateTime expected, ZonedDateTime departure) {
        Ride ride = rideRepository.findForUpdate(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        access.ensureOwner(ride, user);
        if (!RideLifecycle.isUnstarted(ride)) throw new ResponseStatusException(HttpStatus.CONFLICT, "The ride has already started or ended.");
        if (ride.getUpdatedAt() == null || !ride.getUpdatedAt().isEqual(expected)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The ride changed. Refresh before rescheduling.");
        }
        var scheduled = departure.truncatedTo(ChronoUnit.MICROS);
        rules.requireFutureDeparture(scheduled);
        ride.getBriefing().validateDeparture(scheduled);
        if (ride.getScheduledAt() != null && scheduled.isEqual(ride.getScheduledAt())) return views.mapToRideResponse(ride, user);

        var previousPlan = RidePlanSnapshot.capture(ride);
        ride.setScheduledAt(scheduled);
        ride.setImmediateDeparture(false);
        rideRepository.saveAndFlush(ride);
        rules.requireFutureDeparture(scheduled);
        announceChanges(ride, user, previousPlan);
        return views.mapToRideResponse(ride, user);
    }

    @Transactional
    public void deleteRide(UUID rideId, UUID userId, boolean isAdmin) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!RideAccess.isCreator(ride, userId) && !isAdmin) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only ride creator or admin can delete the ride");
        }

        if (!isAdmin && "CANCELLED".equals(ride.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,"The cancellation history remains available to ride members.");
        }
        rideRepository.delete(ride);
    }

    private record RouteSnapshot(java.time.ZonedDateTime revision, List<Waypoint> waypoints) {}

    private RouteSnapshot readRouteSnapshot(UUID rideId, UUID userId, RideDto.CreateRideRequest request) {
        return readTransactions.execute(tx -> {
            Ride ride = rideRepository.findByIdWithWaypoints(rideId)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
            access.ensureLeaderAccess(ride, userId);
            if ("CANCELLED".equals(ride.getStatus())) throw new ResponseStatusException(HttpStatus.CONFLICT,"The ride was cancelled.");
            if (!RideAccess.isCreator(ride, userId) && request != null && (request.getTitle() != null || request.getDescription() != null
                    || request.getPrivacy() != null || request.getVehicleProfile() != null || request.getImageUrl() != null
                    || request.suppliesDeparture())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the owner can edit ride settings. Submit route fields only.");
            }
            return new RouteSnapshot(ride.getUpdatedAt(), new java.util.ArrayList<>(ride.getWaypoints()));
        });
    }

    private Ride lockUnchangedRide(UUID rideId, UUID userId, java.time.ZonedDateTime revision) {
        Ride ride = rideRepository.findForUpdate(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        access.ensureLeaderAccess(ride, userId);
        if ("CANCELLED".equals(ride.getStatus())) throw new ResponseStatusException(HttpStatus.CONFLICT,"The ride was cancelled.");
        if (!java.util.Objects.equals(revision, ride.getUpdatedAt())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride changed during route calculation. Reload and retry.");
        return ride;
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RideDto.RideResponse optimizeRideWaypoints(UUID rideId, UUID userId) {
        var snapshot = readRouteSnapshot(rideId, userId, null);
        var waypoints = snapshot.waypoints();
        waypoints.sort(java.util.Comparator.comparingInt(Waypoint::getSequenceOrder));
        var optimized = optimizerService.optimizeWaypoints(waypoints);
        var points = new ArrayList<RideDto.WaypointRequest>(optimized.size());
        for (var stop : optimized) {
            points.add(new RideDto.WaypointRequest(points.size(), stop.getLocationName(), stop.getLatitude(),
                    stop.getLongitude(), stop.getIsStopover()));
        }
        var result = graphHopperClient.calculateRoute(points);
        return writeTransactions.execute(tx -> {
            Ride ride = lockUnchangedRide(rideId, userId, snapshot.revision());
            var previousPlan = RidePlanSnapshot.capture(ride);
            Map<UUID, Waypoint> current = ride.getWaypoints().stream().collect(Collectors.toMap(Waypoint::getId, wp -> wp));
            var ids = optimized.stream().map(Waypoint::getId).collect(Collectors.toSet());
            if (optimized.size() != current.size() || !ids.equals(current.keySet())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride stops changed during optimization. Reload and retry.");
            for (int index = 0; index < optimized.size(); index++) {
                current.get(optimized.get(index).getId()).setSequenceOrder(index);
            }
            if (!optimized.isEmpty() && !waypoints.getLast().getId().equals(optimized.getLast().getId())) {
                ride.setEndLocationName(optimized.getLast().getLocationName());
            }
            RidePlanRules.recordRoute(ride,result);
            ride.setUpdatedAt(java.time.ZonedDateTime.now());
            ride.getWaypoints().sort(java.util.Comparator.comparingInt(Waypoint::getSequenceOrder));
            rideRepository.saveAndFlush(ride);
            announceChanges(ride,userId,previousPlan);
            return views.mapToRideResponse(ride, userId);
        });
    }

    @Transactional
    public RideDto.ParticipantResponse joinRide(UUID rideId, UUID userId) {
        return membership.joinRide(rideId, userId);
    }

    @Transactional
    public void leaveRide(UUID rideId, UUID userId) {
        membership.leaveRide(rideId, userId);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<RideDto.ParticipantResponse> getRideParticipants(UUID rideId, UUID viewer) {
        return membership.getRideParticipants(rideId, viewer);
    }

    public List<RideDto.ParticipantResponse> getRideParticipants(UUID rideId) {
        return membership.getRideParticipants(rideId);
    }

    @Transactional
    public RideDto.ParticipantResponse inviteUser(UUID rideId, UUID inviterId, String email) {
        return membership.inviteUser(rideId, inviterId, email);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<RideDto.InvitationResponse> getMyInvitations(UUID userId) {
        return membership.getMyInvitations(userId);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public RideDto.RideMembershipResponse getMembership(UUID rideId, UUID userId) {
        return membership.getMembership(rideId, userId);
    }

    @Transactional(readOnly = true)
    public boolean isRideMember(UUID rideId, UUID userId) {
        return membership.isRideMember(rideId, userId);
    }

    @Transactional(readOnly = true)
    public List<UUID> trackingMembers(UUID rideId, UUID viewer) {
        return membership.trackingMembers(rideId, viewer);
    }

    @Transactional
    public RideDto.RideResponse startRide(UUID rideId, UUID userId) {
        return lifecycle.startRide(rideId, userId);
    }

    @Transactional
    public RideDto.RideResponse endRide(UUID rideId, UUID userId) {
        return lifecycle.endRide(rideId, userId);
    }

    @Transactional
    public RideDto.ParticipantResponse acceptParticipant(UUID rideId, UUID requesterId, UUID participantUserId) {
        return membership.acceptParticipant(rideId, requesterId, participantUserId);
    }

    @Transactional
    public RideDto.ParticipantResponse rejectParticipant(UUID rideId, UUID requesterId, UUID participantUserId) {
        return membership.rejectParticipant(rideId, requesterId, participantUserId);
    }

    @Transactional
    public void removeParticipant(UUID rideId, UUID leaderId, UUID participantUserId) {
        membership.removeParticipant(rideId, leaderId, participantUserId);
    }

    @Transactional
    public RideDto.RideResponse updateRideStatus(UUID rideId, UUID userId, String status) {
        return lifecycle.updateRideStatus(rideId, userId, status);
    }

    @Transactional
    public RideLocationSnapshot saveLocationSnapshot(UUID rideId, UUID userId, Double latitude, Double longitude, Double speedKmh, Double heading) {
        return saveLocationSnapshot(rideId, userId, latitude, longitude, speedKmh, heading, java.time.ZonedDateTime.now());
    }

    @Transactional
    public RideLocationSnapshot saveLocationSnapshot(UUID rideId, UUID userId, Double latitude, Double longitude, Double speedKmh, Double heading, java.time.ZonedDateTime observedAt) {
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!isActiveRideMember(rideId, userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "User is not a valid participant of this ride");
        }

        if (!"ACTIVE".equalsIgnoreCase(ride.getStatus())) {
            return null; // Gracefully ignore location updates if ride is not active
        }

        if (latitude == null || longitude == null || !Double.isFinite(latitude) || !Double.isFinite(longitude)
                || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
                || (speedKmh != null && !Double.isFinite(speedKmh)) || (heading != null && !Double.isFinite(heading))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Valid GPS coordinates are required");
        }
        var now = java.time.ZonedDateTime.now();
        if (observedAt == null || observedAt.isAfter(now.plusSeconds(5)) || observedAt.isBefore(now.minusMinutes(2))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid location timestamp");
        }
        locationSnapshotRepository.upsertLatest(UUID.randomUUID(), rideId, userId, latitude, longitude,
                speedKmh != null ? speedKmh : 0, heading != null ? heading : 0, observedAt);
        return locationSnapshotRepository.findByRideIdAndUserId(rideId, userId).orElseThrow();
    }

    @Transactional(readOnly = true)
    public List<RideLocationSnapshot> getRideLocationSnapshots(UUID rideId, UUID userId) {
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        if (!isActiveRideMember(rideId, userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "User is not a valid participant of this ride");
        }
        if (!"ACTIVE".equalsIgnoreCase(ride.getStatus())) return List.of();
        // A membership permits live group features. It does not grant access to
        // another rider's stored measurement after that rider stops sharing.
        return locationSnapshotRepository.findByRideIdAndUserIdAndObservedAtAfter(
                        rideId, userId, java.time.ZonedDateTime.now(clock).minusHours(24))
                .stream().toList();
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 3600000, initialDelay = 60000)
    @Transactional
    public void purgeExpiredLocationSnapshots() {
        locationSnapshotRepository.deleteObservedBefore(java.time.ZonedDateTime.now(clock).minusHours(24));
    }

    private boolean isActiveRideMember(UUID rideId, UUID userId) {
        return participantRepository.findByRideIdAndUserId(rideId, userId)
                .filter(p -> "ACCEPTED".equalsIgnoreCase(p.getStatus()))
                .isPresent();
    }

    @Transactional(readOnly = true)
    public RideDto.RidePreviewResponse getRideByJoinCode(String joinCode) {
        Ride ride = rideRepository.findByJoinCode(joinCode)
                .filter(found -> "PRIVATE".equals(found.getPrivacy()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Invalid join code"));

        List<RideDto.WaypointResponse> waypointResponses = ride.getWaypoints().stream()
                .map(wp -> RideDto.WaypointResponse.builder()
                        .id(wp.getId())
                        .sequenceOrder(wp.getSequenceOrder())
                        .locationName(wp.getLocationName())
                        .latitude(wp.getLatitude())
                        .longitude(wp.getLongitude())
                        .stopPlan(wp.getStopPlan())
                        .isStopover(wp.getIsStopover())
                        .build())
                .collect(Collectors.toList());

        var preview = new RideDto.RidePreviewResponse(
                ride.getId(),
                ride.getTitle(),
                ride.getDescription(),
                ride.getStartLocationName(),
                ride.getEndLocationName(),
                ride.getTotalDistanceKm(),
                waypointResponses
        );
        preview.setRouting(com.ridersync.rides.dto.RoutingDetails.saved(ride.getVehicleProfile(),ride.getRouteProvider()));
        preview.setStatus(ride.getStatus());
        preview.setScheduledAt(ride.getScheduledAt());
        preview.setDepartureMode(ride.getDepartureMode());
        preview.setScheduleState(RideViews.scheduleState(ride, views.scheduleClock()));
        preview.setBriefing(ride.getBriefing());
        preview.setParticipantCount((int) participantRepository.countByRideId(ride.getId()));
        return preview;
    }

    @Transactional
    public RideDto.ParticipantResponse joinRideByCode(String joinCode, UUID userId) {
        return membership.joinRideByCode(joinCode, userId);
    }

}
