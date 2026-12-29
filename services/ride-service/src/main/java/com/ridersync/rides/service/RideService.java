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
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
@SuppressWarnings("null")
public class RideService {

    private final Clock clock;
    private final RidePublication publication;
    private final RideLifecycle lifecycle;
    private final java.util.Optional<RealtimeLocationAuthority> realtime;
    private final RideMembership membership;
    private final RideAccess access;
    private final RideViews views;
    private final RidePlanRules rules;
    private final RideRepository rideRepository;
    private final WaypointRepository waypointRepository;
    private final RideParticipantRepository participantRepository;
    private final RideLocationSnapshotRepository locationSnapshotRepository;
    private final GraphHopperClient graphHopperClient;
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
            JdbcTemplate jdbc,
            java.util.Optional<RealtimeLocationAuthority> realtime) {
        this.realtime = realtime;
        this.clock = clock;
        this.rideRepository = rideRepository;
        this.waypointRepository = waypointRepository;
        this.participantRepository = participantRepository;
        this.locationSnapshotRepository = locationSnapshotRepository;
        this.graphHopperClient = graphHopperClient;
        this.optimizerService = optimizerService;
        this.readTransactions = new TransactionTemplate(transactionManager);
        this.readTransactions.setReadOnly(true);
        this.writeTransactions = new TransactionTemplate(transactionManager);
        this.views = new RideViews(participantRepository);
        this.access = new RideAccess(participantRepository);
        this.rules = new RidePlanRules(clock, rideRepository);
        this.publication = new RidePublication(rideRepository, waypointRepository, participantRepository,
                graphHopperClient, eventPublisher, clock, writeTransactions, jdbc, views, rules);
        this.membership = new RideMembership(rideRepository, participantRepository, locationSnapshotRepository,
                eventPublisher, authServiceClient, access, views, realtime);
        this.lifecycle = new RideLifecycle(rideRepository, participantRepository, access, views);
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RideDto.RideResponse createRide(UUID creatorId, RideDto.CreateRideRequest request, UUID key) {
        return publication.publish(creatorId, request, key);
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RideDto.RideResponse createRide(UUID creatorId, RideDto.CreateRideRequest request) {
        return publication.publish(creatorId, request, null);
    }

    // Keep visibility checks and the subsequent waypoint fetch in the same database snapshot.
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<RideDto.RideResponse> getAllRides(String status, Boolean mineOnly, UUID userId) {
        return getAllRides(status, mineOnly, userId, 0, 50, "", "all");
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<RideDto.RideResponse> getAllRides(String status, Boolean mineOnly, UUID userId, int page, int limit, String search, String view) {
        return readPage(status, mineOnly, userId, page, limit, search, view).data();
    }

    private record RidePage(List<RideDto.RideResponse> data, List<UUID> joined) {}

    private RidePage readPage(String status, Boolean mineOnly, UUID userId, int page, int limit, String search, String view) {
        boolean mine = Boolean.TRUE.equals(mineOnly);
        if (mine && userId == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        if (page < 0 || page > 100000 || limit < 1 || limit > 100 || search.length() > 200 || !List.of("all", "upcoming", "history").contains(view)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid pagination or filters");
        }
        var rows = rideRepository.findVisibleRides(status == null || status.isBlank() ? null : status, mine,
                userId, search.toLowerCase(java.util.Locale.ROOT), view, limit, page * limit);
        if (rows.isEmpty()) return new RidePage(List.of(), List.of());

        var ids = rows.stream().map(row -> row.ride().getId()).toList();
        var stops = new HashMap<UUID, List<RideDto.WaypointResponse>>();
        for (var point : waypointRepository.findPageWaypoints(ids)) {
            stops.computeIfAbsent(point.rideId(), ignored -> new ArrayList<>()).add(RideDto.WaypointResponse.builder()
                    .id(point.id()).sequenceOrder(point.order()).locationName(point.name())
                    .latitude(point.latitude()).longitude(point.longitude())
                    .stopPlan(point.stopPlan()).isStopover(point.stopover()).build());
        }

        var data = new ArrayList<RideDto.RideResponse>(rows.size());
        var joined = new ArrayList<UUID>();
        for (var row : rows) {
            UUID id = row.ride().getId();
            if (row.joined()) joined.add(id);
            data.add(views.mapToRideResponse(row.ride(), userId, row.occupiedSeats(), stops.getOrDefault(id, List.of())));
        }
        return new RidePage(data, joined);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String,Object> getRidePage(String status, Boolean mineOnly, UUID userId, int page, int limit, String search, String view) {
        var result = readPage(status, mineOnly, userId, page, limit, search, view);
        long total = rideRepository.countVisibleRides(status == null || status.isBlank() ? null : status, Boolean.TRUE.equals(mineOnly), userId, search.toLowerCase(java.util.Locale.ROOT), view);
        return Map.of("data", result.data(), "total", total, "total_pages", (total + limit - 1) / limit, "joined_ids", result.joined());
    }

    @Transactional(readOnly = true)
    public Map<String,Object> getMyStats(UUID userId) {
        if (userId == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        long total=0, completed=0;
        double distance=0, duration=0;
        for (Object[] row : rideRepository.aggregateUserRides(userId)) {
            long count=((Number)row[1]).longValue(); total+=count;
            if ("COMPLETED".equals(row[0])) completed+=count;
            distance+=((Number)row[2]).doubleValue(); duration+=((Number)row[3]).doubleValue();
        }
        return Map.of("total",total,"completed",completed,"upcoming",total-completed,"total_distance_km",distance,"total_duration_min",duration);
    }

    @Transactional(readOnly = true)
    public RideDto.RideResponse getRideById(UUID rideId, UUID userId) {
        var ride = visibleRideWithWaypoints(rideId, userId);
        return views.mapToRideResponse(ride, userId);
    }

    public record MapSnapshot(RideDto.MapRide ride, List<RideDto.ParticipantResponse> participants,
                              ResponseStatusException rosterError) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public MapSnapshot mapSnapshot(UUID rideId, UUID userId) {
        var ride = visibleRideWithWaypoints(rideId, userId);
        var revision = ride.getUpdatedAt();
        var projection = new RideDto.MapRide(ride.getId(), ride.getCreatorId(), ride.getTitle(), ride.getPrivacy(),
                ride.getStatus(), revision == null ? null : revision.toOffsetDateTime().toString(), RideViews.waypoints(ride));
        try {
            return new MapSnapshot(projection, membership.visibleRoster(rideId, userId), null);
        } catch (ResponseStatusException denied) {
            return new MapSnapshot(projection, null, denied);
        }
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<RideDto.ParticipantResponse> mapRoster(UUID rideId, UUID userId) {
        return membership.visibleRoster(rideId, userId);
    }

    public List<RideDto.ParticipantResponse> enrichMapProfiles(List<RideDto.ParticipantResponse> roster, boolean includeAvatars) {
        return membership.enrichMapProfiles(roster, includeAvatars);
    }

    private Ride visibleRideWithWaypoints(UUID rideId, UUID userId) {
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

        return ride;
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
        if (RideAccess.isCreator(ride, userId)) {
            updateRideSettings(ride, request);
        }
        ride.setUpdatedAt(java.time.ZonedDateTime.now());
        ride.setStartLocationName(request.getStartLocationName());
        ride.setEndLocationName(request.getEndLocationName());
        ride.setTotalDistanceKm(routeResult.getDistanceKm());
        ride.setEstimatedDurationMin(routeResult.getDurationMin());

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

        ride = rideRepository.save(ride);
        return views.mapToRideResponse(ride, userId);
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
        ride.getBriefing().apply(patch,ride.getScheduledAt(),clock);
        var cap = ride.getBriefing().getParticipantCap();
        if (cap != null && cap < participantRepository.countByRideId(rideId))
            throw new RideFieldException("briefing.participant_cap","The cap must include all currently accepted riders and the owner.");
        rideRepository.saveAndFlush(ride);
        return views.mapToRideResponse(ride,user);
    }

    @Transactional
    public void deleteRide(UUID rideId, UUID userId, boolean isAdmin) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!RideAccess.isCreator(ride, userId) && !isAdmin) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only ride creator or admin can delete the ride");
        }

        realtime.ifPresent(authority -> authority.removeRoom(rideId, ride.getCreatorId(),
                participantRepository.trackingRiderIds(rideId)));
        rideRepository.delete(ride);
    }

    private record RouteSnapshot(java.time.ZonedDateTime revision, List<Waypoint> waypoints) {}

    private RouteSnapshot readRouteSnapshot(UUID rideId, UUID userId, RideDto.CreateRideRequest request) {
        return readTransactions.execute(tx -> {
            Ride ride = rideRepository.findByIdWithWaypoints(rideId)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
            access.ensureLeaderAccess(ride, userId);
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
            Map<UUID, Waypoint> current = ride.getWaypoints().stream().collect(Collectors.toMap(Waypoint::getId, wp -> wp));
            var ids = optimized.stream().map(Waypoint::getId).collect(Collectors.toSet());
            if (optimized.size() != current.size() || !ids.equals(current.keySet())) throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride stops changed during optimization. Reload and retry.");
            for (int index = 0; index < optimized.size(); index++) {
                current.get(optimized.get(index).getId()).setSequenceOrder(index);
            }
            if (!optimized.isEmpty() && !waypoints.getLast().getId().equals(optimized.getLast().getId())) {
                ride.setEndLocationName(optimized.getLast().getLocationName());
            }
            ride.setTotalDistanceKm(result.getDistanceKm());
            ride.setEstimatedDurationMin(result.getDurationMin());
            ride.setUpdatedAt(java.time.ZonedDateTime.now());
            ride.getWaypoints().sort(java.util.Comparator.comparingInt(Waypoint::getSequenceOrder));
            rideRepository.saveAndFlush(ride);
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

    @Transactional(readOnly = true, isolation = Isolation.READ_COMMITTED)
    public RideDto.RideMembershipResponse getMembership(UUID rideId, UUID userId) {
        realtime.ifPresent(authority -> authority.awaitMembership(rideId, userId));
        return membership.getMembership(rideId, userId);
    }

    @Transactional(readOnly = true)
    public boolean isRideMember(UUID rideId, UUID userId) {
        return membership.isRideMember(rideId, userId);
    }

    @Transactional(readOnly = true, isolation = Isolation.READ_COMMITTED)
    public List<UUID> trackingMembers(UUID rideId, UUID viewer) {
        realtime.ifPresent(authority -> authority.awaitMembership(rideId, viewer));
        return membership.trackingMembers(rideId, viewer);
    }

    @Transactional
    public RideDto.RideResponse startRide(UUID rideId, UUID userId) {
        return lifecycle.startRide(rideId, userId);
    }

    @Transactional
    public RideDto.RideResponse endRide(UUID rideId, UUID userId) {
        var result = lifecycle.endRide(rideId, userId);
        realtime.ifPresent(authority -> authority.checkpoint(rideId));
        return result;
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
        var result = lifecycle.updateRideStatus(rideId, userId, status);
        if ("COMPLETED".equalsIgnoreCase(result.getStatus())) realtime.ifPresent(authority -> authority.checkpoint(rideId));
        return result;
    }

    @Transactional
    public RideLocationSnapshot saveLocationSnapshot(UUID rideId, UUID userId, Double latitude, Double longitude, Double speedKmh, Double heading) {
        return saveLocationSnapshot(rideId, userId, latitude, longitude, speedKmh, heading, java.time.ZonedDateTime.now());
    }

    @Transactional
    public RideLocationSnapshot saveLocationSnapshot(UUID rideId, UUID userId, Double latitude, Double longitude, Double speedKmh, Double heading, java.time.ZonedDateTime observedAt) {
        realtime.ifPresent(authority -> authority.awaitMembership(rideId, userId));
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
        if (realtime.isPresent()) {
            // Existing web clients also upload through realtime. Replaying a
            // delayed history request must not republish a stopped position.
            return realtime.get().current(rideId, List.of(userId)).stream().findFirst().orElse(null);
        }
        locationSnapshotRepository.upsertLatest(UUID.randomUUID(), rideId, userId, latitude, longitude,
                speedKmh != null ? speedKmh : 0, heading != null ? heading : 0, observedAt);
        return locationSnapshotRepository.findByRideIdAndUserId(rideId, userId).orElseThrow();
    }

    @Transactional(readOnly = true, isolation = Isolation.READ_COMMITTED)
    public List<RideLocationSnapshot> getRideLocationSnapshots(UUID rideId, UUID userId) {
        realtime.ifPresent(authority -> authority.awaitMembership(rideId, userId));
        rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!isActiveRideMember(rideId, userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "User is not a valid participant of this ride");
        }

        if (realtime.isPresent()) return realtime.get().current(rideId, membership.trackingMembers(rideId, userId));
        return locationSnapshotRepository.findByRideId(rideId);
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
        preview.setBriefing(ride.getBriefing());
        preview.setParticipantCount((int) participantRepository.countByRideId(ride.getId()));
        return preview;
    }

    @Transactional
    public RideDto.ParticipantResponse joinRideByCode(String joinCode, UUID userId) {
        return membership.joinRideByCode(joinCode, userId);
    }

}
