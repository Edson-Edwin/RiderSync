package com.ridersync.rides.service;

import com.ridersync.rides.client.AuthServiceClient;
import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideLocationSnapshot;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.repository.RideLocationSnapshotRepository;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.repository.WaypointRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.dao.DataIntegrityViolationException;

import java.time.Clock;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.ArrayList;
import java.util.TreeMap;
import java.util.Collections;
import java.util.UUID;
import java.util.stream.Collectors;
import java.security.SecureRandom;
import java.util.Optional;
import com.ridersync.rides.util.Base58Encoder;

@Service
@SuppressWarnings("null")
public class RideService {

    private final Clock clock;
    private final RideRepository rideRepository;
    private final WaypointRepository waypointRepository;
    private final RideParticipantRepository participantRepository;
    private final RideLocationSnapshotRepository locationSnapshotRepository;
    private final GraphHopperClient graphHopperClient;
    private final RideEventPublisher eventPublisher;
    private final JspritOptimizerService optimizerService;
    private final AuthServiceClient authServiceClient;
    private final org.springframework.transaction.support.TransactionTemplate readTransactions;
    private final org.springframework.transaction.support.TransactionTemplate writeTransactions;

    public RideService(RideRepository rideRepository, WaypointRepository waypointRepository, RideParticipantRepository participantRepository, RideLocationSnapshotRepository locationSnapshotRepository, GraphHopperClient graphHopperClient, RideEventPublisher eventPublisher, JspritOptimizerService optimizerService, AuthServiceClient authServiceClient, org.springframework.transaction.PlatformTransactionManager transactionManager, Clock clock) {
        this.clock = clock;
        this.rideRepository = rideRepository;
        this.waypointRepository = waypointRepository;
        this.participantRepository = participantRepository;
        this.locationSnapshotRepository = locationSnapshotRepository;
        this.graphHopperClient = graphHopperClient;
        this.eventPublisher = eventPublisher;
        this.optimizerService = optimizerService;
        this.authServiceClient = authServiceClient;
        this.readTransactions = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        this.readTransactions.setReadOnly(true);
        this.writeTransactions = new org.springframework.transaction.support.TransactionTemplate(transactionManager);
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RideDto.RideResponse createRide(UUID creatorId, RideDto.CreateRideRequest request) {
        validateDeparture(request, null, true);
        var itinerary = orderedWaypoints(request.getWaypoints());
        var routeResult = graphHopperClient.calculateRoute(itinerary);
        return writeTransactions.execute(tx -> persistNewRide(creatorId, request, itinerary, routeResult));
    }

    private List<RideDto.WaypointRequest> orderedWaypoints(List<RideDto.WaypointRequest> submitted) {
        var byOrder = new TreeMap<Integer, RideDto.WaypointRequest>();
        for (var point : submitted) {
            if (point == null || point.getSequenceOrder() == null || point.getSequenceOrder() < 0) {
                throw new RideFieldException("waypoints", RideDto.WaypointRequest.INVALID_ORDER);
            }
            if (byOrder.putIfAbsent(point.getSequenceOrder(), point) != null) {
                throw new RideFieldException("waypoints", "Multiple stops have sequence_order "
                        + point.getSequenceOrder() + ". Give each visit its own position.");
            }
        }
        // Older clients may number from one or leave gaps between stops.
        var itinerary = new ArrayList<RideDto.WaypointRequest>(byOrder.size());
        for (var point : byOrder.values()) {
            itinerary.add(new RideDto.WaypointRequest(itinerary.size(), point.getLocationName(),
                    point.getLatitude(), point.getLongitude(), point.getIsStopover()));
        }
        return itinerary;
    }

    private RideDto.RideResponse persistNewRide(UUID creatorId, RideDto.CreateRideRequest request,
            List<RideDto.WaypointRequest> itinerary, GraphHopperClient.RouteCalculationResult routeResult) {

        String privacy = request.getPrivacy() == null ? "PUBLIC" : request.getPrivacy();
        UUID rideId = UUID.randomUUID();

        Ride ride = Ride.builder()
                .id(rideId)
                .creatorId(creatorId)
                .title(request.getTitle())
                .description(request.getDescription())
                .status("PLANNED")
                .privacy(privacy)
                .joinCode("PRIVATE".equals(privacy) ? generateJoinCode() : null)
                .startLocationName(request.getStartLocationName())
                .endLocationName(request.getEndLocationName())
                .vehicleProfile(request.getVehicleProfile())
                .imageUrl(request.getImageUrl())
                .scheduledAt(request.getScheduledAt())
                .totalDistanceKm(routeResult.getDistanceKm())
                .estimatedDurationMin(routeResult.getDurationMin())
                .build();

        ride.setImmediateDeparture("IMMEDIATE".equals(request.getDepartureMode()));
        ride = rideRepository.save(ride);

        for (RideDto.WaypointRequest wpReq : itinerary) {
            Waypoint wp = Waypoint.builder()
                    .ride(ride)
                    .sequenceOrder(wpReq.getSequenceOrder())
                    .locationName(wpReq.getLocationName())
                    .latitude(wpReq.getLatitude())
                    .longitude(wpReq.getLongitude())
                    .isStopover(Boolean.TRUE.equals(wpReq.getIsStopover()))
                    .build();
            waypointRepository.save(wp);
            ride.getWaypoints().add(wp);
        }

        RideParticipant creatorParticipant = RideParticipant.builder()
                .rideId(ride.getId())
                .userId(creatorId)
                .role("LEADER")
                .status("ACCEPTED")
                .build();
        participantRepository.saveAndFlush(creatorParticipant);

        // The route request or the database flush may have outlasted the chosen time.
        // An exception here rolls back the ride, waypoints and leader membership together.
        validateDeparture(request, null, true);
        eventPublisher.publishRideCreated(ride.getId(), creatorId, ride.getTitle());

        return mapToRideResponse(ride, creatorId);
    }

    private void validateDeparture(RideDto.CreateRideRequest request, ZonedDateTime previous, boolean planned) {
        var departure = request.getScheduledAt();
        String mode = request.getDepartureMode();
        if (mode != null) {
            switch (mode) {
                case "IMMEDIATE" -> {
                    if (departure != null) {
                        throw new RideFieldException("scheduled_at", "Remove the scheduled departure or choose a scheduled ride.");
                    }
                }
                case "SCHEDULED" -> {
                    if (departure == null) {
                        throw new RideFieldException("scheduled_at", "Choose a departure date and time for the scheduled ride.");
                    }
                }
                default -> throw new RideFieldException("departure_mode", "Choose IMMEDIATE or SCHEDULED for the departure mode.");
            }
        }
        // A route-only edit may retain its original departure, including on older rides.
        if (!planned || departure == null || (previous != null && departure.isEqual(previous))) return;
        if (!departure.toInstant().truncatedTo(ChronoUnit.MICROS).isAfter(clock.instant())) {
            throw new RideFieldException("scheduled_at", "Choose a future departure date and time, or choose an immediate ride.");
        }
    }

    // Keep visibility checks and the subsequent waypoint fetch in the same database snapshot.
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<RideDto.RideResponse> getAllRides(String status, Boolean mineOnly, UUID userId) {
        return getAllRides(status, mineOnly, userId, 0, 50, "", "all");
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<RideDto.RideResponse> getAllRides(String status, Boolean mineOnly, UUID userId, int page, int limit, String search, String view) {
        boolean mine = Boolean.TRUE.equals(mineOnly);
        if (mine && userId == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        if (page < 0 || page > 100000 || limit < 1 || limit > 100 || search.length() > 200 || !List.of("all", "upcoming", "history").contains(view)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid pagination or filters");
        }
        List<UUID> ids = rideRepository.findVisibleRideIds(status == null || status.isBlank() ? null : status, mine, userId, search.toLowerCase(java.util.Locale.ROOT), view, org.springframework.data.domain.PageRequest.of(page,limit));
        if (ids.isEmpty()) return List.of();
        Map<UUID,Ride> rides = rideRepository.findAllWithWaypoints(ids).stream().collect(Collectors.toMap(Ride::getId, r -> r));
        Map<UUID,Long> counts = rideRepository.countParticipantsByRideIds(ids).stream().collect(Collectors.toMap(row -> (UUID)row[0], row -> ((Number)row[1]).longValue()));
        return ids.stream().filter(rides::containsKey).map(id -> mapToRideResponse(rides.get(id), userId, counts.getOrDefault(id,0L))).collect(Collectors.toList());
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String,Object> getRidePage(String status, Boolean mineOnly, UUID userId, int page, int limit, String search, String view) {
        var data = getAllRides(status, mineOnly, userId, page, limit, search, view);
        long total = rideRepository.countVisibleRides(status == null || status.isBlank() ? null : status, Boolean.TRUE.equals(mineOnly), userId, search.toLowerCase(java.util.Locale.ROOT), view);
        var ids = data.stream().map(RideDto.RideResponse::getId).toList();
        var joined = userId == null || ids.isEmpty() ? List.<UUID>of() : participantRepository.findAcceptedRideIds(userId, ids);
        return Map.of("data", data, "total", total, "total_pages", (total + limit - 1) / limit, "joined_ids", joined);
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
        // Use JOIN FETCH to load waypoints in a single query (avoids LazyInitializationException)
        Ride ride = rideRepository.findByIdWithWaypoints(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        
        if (!"PUBLIC".equals(ride.getPrivacy())) {
            if (userId == null) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required to view private rides");
            }
            if (!isCreator(ride, userId) && !isRideMember(rideId, userId)) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only ride members can view this private ride");
            }
        }
        
        long participantCount = participantRepository.countByRideId(rideId);
        return mapToRideResponse(ride, userId, participantCount);
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RideDto.RideResponse updateRide(UUID rideId, UUID userId, RideDto.CreateRideRequest request) {
        var snapshot = readRouteSnapshot(rideId, userId, request);
        if (request.getExpectedUpdatedAt() != null && !request.getExpectedUpdatedAt().toInstant().equals(snapshot.revision().toInstant()))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The ride changed on another device. Reload the latest route before saving.");
        var itinerary = orderedWaypoints(request.getWaypoints());
        var result = graphHopperClient.calculateRoute(itinerary);
        return writeTransactions.execute(tx -> persistRideUpdate(rideId, userId, snapshot.revision(), request, itinerary, result));
    }

    private RideDto.RideResponse persistRideUpdate(UUID rideId, UUID userId, java.time.ZonedDateTime revision, RideDto.CreateRideRequest request,
            List<RideDto.WaypointRequest> itinerary, GraphHopperClient.RouteCalculationResult routeResult) {
        Ride ride = lockUnchangedRide(rideId, userId, revision);
        if (isCreator(ride, userId)) {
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
            waypointRepository.save(wp);
            ride.getWaypoints().add(wp);
        }

        ride = rideRepository.save(ride);
        return mapToRideResponse(ride, userId);
    }

    private void updateRideSettings(Ride ride, RideDto.CreateRideRequest request) {
        if (request.getTitle() == null || request.getTitle().isBlank()) {
            throw new RideFieldException("title", "Give the ride a title.");
        }
        boolean planned = "PLANNED".equals(ride.getStatus()) || "PUBLISHED".equals(ride.getStatus());
        validateDeparture(request, ride.getScheduledAt(), planned);
        ride.setTitle(request.getTitle());
        ride.setDescription(request.getDescription());
        String privacy = request.getPrivacy();
        if (privacy != null && !privacy.equals(ride.getPrivacy())) {
            ride.setPrivacy(privacy);
            ride.setJoinCode("PRIVATE".equals(privacy) ? generateJoinCode() : null);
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
    public void deleteRide(UUID rideId, UUID userId, boolean isAdmin) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!isCreator(ride, userId) && !isAdmin) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only ride creator or admin can delete the ride");
        }

        rideRepository.delete(ride);
    }

    private record RouteSnapshot(java.time.ZonedDateTime revision, List<Waypoint> waypoints) {}

    private RouteSnapshot readRouteSnapshot(UUID rideId, UUID userId, RideDto.CreateRideRequest request) {
        return readTransactions.execute(tx -> {
            Ride ride = rideRepository.findByIdWithWaypoints(rideId)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
            ensureLeaderAccess(ride, userId);
            if (!isCreator(ride, userId) && request != null && (request.getTitle() != null || request.getDescription() != null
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
        ensureLeaderAccess(ride, userId);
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
            return mapToRideResponse(ride, userId);
        });
    }

    @Transactional
    public RideDto.ParticipantResponse joinRide(UUID rideId, UUID userId) {
        Ride ride = rideRepository.findForUpdate(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!"PLANNED".equalsIgnoreCase(ride.getStatus()) && !"PUBLISHED".equalsIgnoreCase(ride.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride is no longer accepting new members");
        }

        Optional<RideParticipant> existingParticipant = participantRepository.findByRideIdAndUserId(rideId, userId);
        if (existingParticipant.isPresent() && "ACCEPTED".equalsIgnoreCase(existingParticipant.get().getStatus())) {
            return mapToParticipantResponse(existingParticipant.get());
        }
        if (!"PUBLIC".equals(ride.getPrivacy())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Use the private ride code or accept your invitation to join");
        }
        if (existingParticipant.isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Respond to your existing invitation instead");
        }

        RideParticipant participant = RideParticipant.builder()
                .rideId(rideId)
                .userId(userId)
                .role("RIDER")
                .status("ACCEPTED")
                .build();

        participant = participantRepository.save(participant);
        eventPublisher.publishParticipantJoined(rideId, userId);

        return mapToParticipantResponse(participant);
    }

    @Transactional
    public void leaveRide(UUID rideId, UUID userId) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (isCreator(ride, userId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Transfer ownership before leaving this ride.");
        }

        participantRepository.deleteByRideIdAndUserId(rideId, userId);
        locationSnapshotRepository.deleteByRideIdAndUserId(rideId, userId);
    }

    public List<RideDto.ParticipantResponse> getRideParticipants(UUID rideId) {
        Ride ride = rideRepository.findById(rideId).orElse(null);
        List<RideParticipant> participants = new java.util.ArrayList<>(participantRepository.findByRideId(rideId));
        
        if (ride != null && ride.getCreatorId() != null) {
            boolean creatorExists = participants.stream()
                .anyMatch(p -> p.getUserId().equals(ride.getCreatorId()));
            if (!creatorExists) {
                RideParticipant creator = RideParticipant.builder()
                    .rideId(rideId)
                    .userId(ride.getCreatorId())
                    .role("LEADER")
                    .status("ACCEPTED")
                    .joinedAt(ride.getCreatedAt())
                    .build();
                creator.setId(UUID.randomUUID()); // Give it a dummy ID for response mapping
                participants.add(creator);
            }
        }

        List<UUID> userIds = participants.stream().map(RideParticipant::getUserId).collect(Collectors.toList());
        List<Map<String, Object>> users = authServiceClient.getUsersBatch(userIds);
        Map<UUID, String> avatars = new java.util.HashMap<>();
        for (var profile : users) {
            Object avatar = profile.get("avatar_url") != null ? profile.get("avatar_url") : profile.get("avatarUrl");
            if (profile.get("id") != null && avatar != null) avatars.put(UUID.fromString(profile.get("id").toString()), avatar.toString());
        }
        
        Map<UUID, String> userNames = users.stream()
            .filter(u -> u.get("id") != null && (u.get("fullName") != null || u.get("full_name") != null))
            .collect(Collectors.toMap(
                u -> UUID.fromString(u.get("id").toString()),
                u -> u.get("fullName") != null ? u.get("fullName").toString() : u.get("full_name").toString()
            ));

        return participants.stream()
                .map(p -> {
                    RideDto.ParticipantResponse res = mapToParticipantResponse(p);
                    res.setFullName(userNames.getOrDefault(p.getUserId(), "Unknown"));
                    res.setAvatarUrl(avatars.get(p.getUserId()));
                    return res;
                })
                .collect(Collectors.toList());
    }

    @Transactional
    public RideDto.ParticipantResponse inviteUser(UUID rideId, UUID inviterId, String email) {
        rideRepository.lockMembershipChanges(rideId, inviterId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        ensureLeaderAccess(ride, inviterId);

        Map<String, Object> user = authServiceClient.getUserByEmail(email);
        if (user == null || user.get("id") == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found with email: " + email);
        }
        UUID inviteeId = UUID.fromString(user.get("id").toString());

        Optional<RideParticipant> existing = participantRepository.findByRideIdAndUserId(rideId, inviteeId);
        if (existing.isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "User is already invited or a member");
        }

        RideParticipant participant = RideParticipant.builder()
                .rideId(rideId)
                .userId(inviteeId)
                .role("RIDER")
                .status("INVITED")
                .build();
        participant = participantRepository.save(participant);
        return mapToParticipantResponse(participant);
    }

    @Transactional(readOnly = true)
    public List<RideDto.InvitationResponse> getMyInvitations(UUID userId) {
        List<RideParticipant> invitations = participantRepository.findByUserId(userId).stream()
                .filter(p -> "INVITED".equalsIgnoreCase(p.getStatus()))
                .collect(Collectors.toList());

        if (invitations.isEmpty()) return Collections.emptyList();

        List<UUID> rideIds = invitations.stream().map(RideParticipant::getRideId).collect(Collectors.toList());
        Map<UUID, Ride> rides = rideRepository.findAllById(rideIds).stream()
                .collect(Collectors.toMap(Ride::getId, r -> r));

        return invitations.stream().map(p -> {
            Ride ride = rides.get(p.getRideId());
            String rideTitle = ride != null ? ride.getTitle() : "Unknown Ride";
            return new RideDto.InvitationResponse(p.getId(), p.getRideId(), rideTitle, "Ride Leader", p.getStatus(), p.getJoinedAt());
        }).collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public RideDto.RideMembershipResponse getMembership(UUID rideId, UUID userId) {
        var membership = rideRepository.findMembership(rideId, userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        if (membership.getUserId() != null) {
            boolean accepted = "ACCEPTED".equalsIgnoreCase(membership.getStatus());
            return new RideDto.RideMembershipResponse(rideId, userId, membership.getRole(), membership.getStatus(), accepted);
        }
        if (userId != null && userId.equals(membership.getCreatorId())) return new RideDto.RideMembershipResponse(rideId, userId, "CREATOR", "ACCEPTED", true);
        return new RideDto.RideMembershipResponse(rideId, userId, "GUEST", "NOT_MEMBER", false);
    }

    @Transactional(readOnly = true)
    public boolean isRideMember(UUID rideId, UUID userId) {
        if (userId == null) {
            return false;
        }
        Ride ride = rideRepository.findById(rideId).orElse(null);
        if (ride != null && isCreator(ride, userId)) {
            return true;
        }
        return participantRepository.findByRideIdAndUserId(rideId, userId)
                .filter(p -> "ACCEPTED".equalsIgnoreCase(p.getStatus()))
                .isPresent();
    }

    @Transactional(readOnly = true)
    public List<UUID> trackingMembers(UUID rideId, UUID viewer) {
        var membership=rideRepository.findMembership(rideId,viewer)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,"Ride not found"));
        boolean creator=viewer != null && viewer.equals(membership.getCreatorId());
        if (!creator && (membership.getUserId()==null || !"ACCEPTED".equalsIgnoreCase(membership.getStatus())))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Accepted ride membership required");
        var ids = participantRepository.findByRideId(rideId).stream()
                .filter(p -> "ACCEPTED".equalsIgnoreCase(p.getStatus())).map(RideParticipant::getUserId)
                .collect(Collectors.toCollection(java.util.HashSet::new));
        if (membership.getCreatorId()!=null) ids.add(membership.getCreatorId());
        return ids.stream().sorted().toList();
    }

    @Transactional
    public RideDto.RideResponse startRide(UUID rideId, UUID userId) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findByIdWithWaypoints(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        ensureLeaderAccess(ride, userId);

        checkRollCallTransition(rideId, "ACTIVE");

        // Atomic conditional update — prevents two concurrent requests both starting the ride
        int updated = rideRepository.updateStatusConditional(
                rideId, "ACTIVE", List.of("PLANNED", "PUBLISHED"));
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride cannot be started from its current state");
        }
        ride.setStatus("ACTIVE"); // Keep in-memory state consistent for the response
        long participantCount = participantRepository.countByRideId(rideId);
        return mapToRideResponse(ride, userId, participantCount);
    }

    @Transactional
    public RideDto.RideResponse endRide(UUID rideId, UUID userId) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findByIdWithWaypoints(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        ensureLeaderAccess(ride, userId);

        checkRollCallTransition(rideId, "COMPLETED");

        // Atomic conditional update — prevents concurrent end requests
        int updated = rideRepository.updateStatusConditional(rideId, "COMPLETED", List.of("ACTIVE"));
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride is not currently active");
        }
        ride.setStatus("COMPLETED"); // Keep in-memory state consistent for the response
        long participantCount = participantRepository.countByRideId(rideId);
        return mapToRideResponse(ride, userId, participantCount);
    }

    @Transactional
    public RideDto.ParticipantResponse acceptParticipant(UUID rideId, UUID requesterId, UUID participantUserId) {
        rideRepository.lockMembershipChanges(rideId, requesterId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!requesterId.equals(participantUserId)) {
            ensureLeaderAccess(ride, requesterId);
        }

        RideParticipant participant = participantRepository.findForUpdate(rideId, participantUserId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Participant not found in this ride"));

        if (!List.of("PLANNED", "PUBLISHED").contains(ride.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride is no longer accepting members");
        }
        if (!"INVITED".equalsIgnoreCase(participant.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "An outstanding invitation is required");
        }
        participant.setStatus("ACCEPTED");
        participant.setRole("RIDER");
        participant = participantRepository.save(participant);
        return mapToParticipantResponse(participant);
    }

    @Transactional
    public RideDto.ParticipantResponse rejectParticipant(UUID rideId, UUID requesterId, UUID participantUserId) {
        rideRepository.lockMembershipChanges(rideId, requesterId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!requesterId.equals(participantUserId)) {
            ensureLeaderAccess(ride, requesterId);
        }

        RideParticipant participant = participantRepository.findByRideIdAndUserId(rideId, participantUserId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Participant not found in this ride"));

        if (!"INVITED".equals(participant.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "An outstanding invitation is required");
        }
        participant.setStatus("REJECTED");
        participant = participantRepository.save(participant);
        return mapToParticipantResponse(participant);
    }

    @Transactional
    public void removeParticipant(UUID rideId, UUID leaderId, UUID participantUserId) {
        rideRepository.lockMembershipChanges(rideId, leaderId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        ensureOwner(ride, leaderId);

        if (isCreator(ride, participantUserId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot remove the ride creator");
        }

        participantRepository.deleteByRideIdAndUserId(rideId, participantUserId);
        locationSnapshotRepository.deleteByRideIdAndUserId(rideId, participantUserId);
    }

    @Transactional
    public RideDto.RideResponse updateRideStatus(UUID rideId, UUID userId, String status) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        ensureOwner(ride, userId);

        String normalized = normalizeRideStatus(status);
        checkRollCallTransition(rideId, normalized);
        ride.setStatus(normalized);
        ride = rideRepository.save(ride);
        return mapToRideResponse(ride, userId);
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
        rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!isActiveRideMember(rideId, userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "User is not a valid participant of this ride");
        }

        return locationSnapshotRepository.findByRideId(rideId);
    }

    private boolean isActiveRideMember(UUID rideId, UUID userId) {
        return participantRepository.findByRideIdAndUserId(rideId, userId)
                .filter(p -> "ACCEPTED".equalsIgnoreCase(p.getStatus()))
                .isPresent();
    }

    private static boolean isCreator(Ride ride, UUID userId) {
        return userId != null && userId.equals(ride.getCreatorId());
    }

    private void ensureOwner(Ride ride, UUID userId) {
        if (!isCreator(ride, userId)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the ride owner can do this.");
    }

    private void ensureLeaderAccess(Ride ride, UUID userId) {
        if (!isCreator(ride, userId)) {
            RideParticipant participant = participantRepository.findByRideIdAndUserId(ride.getId(), userId)
                    .orElse(null);
            if (ride.getCreatorId() == null || participant == null || !"ACCEPTED".equals(participant.getStatus()) || !"CO_LEADER".equals(participant.getRole())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the ride leader can manage this ride");
            }
        }
    }


    private void checkRollCallTransition(UUID rideId, String target) {
        rideRepository.rollCallTransitionIssue(rideId, target).ifPresent(message -> {
            throw new ResponseStatusException(HttpStatus.CONFLICT, message);
        });
    }

    private String normalizeRideStatus(String status) {
        if (status == null || status.isBlank()) return "PLANNED";
        String normalized = status.trim().toUpperCase();
        if ("PLANNED".equals(normalized) || "PUBLISHED".equals(normalized) || "ACTIVE".equals(normalized) || "COMPLETED".equals(normalized)) {
            return normalized;
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported ride status: " + status);
    }

    private RideDto.RideResponse mapToRideResponse(Ride ride, UUID requesterId) {
        long count = participantRepository.countByRideId(ride.getId());
        return mapToRideResponse(ride, requesterId, count);
    }

    private RideDto.RideResponse mapToRideResponse(Ride ride, UUID requesterId, long participantCount) {
        List<RideDto.WaypointResponse> waypointResponses = ride.getWaypoints().stream()
                .map(wp -> RideDto.WaypointResponse.builder()
                        .id(wp.getId())
                        .sequenceOrder(wp.getSequenceOrder())
                        .locationName(wp.getLocationName())
                        .latitude(wp.getLatitude())
                        .longitude(wp.getLongitude())
                        .isStopover(wp.getIsStopover())
                        .build())
                .collect(Collectors.toList());

        String safeJoinCode = null;
        if (requesterId != null && requesterId.equals(ride.getCreatorId())) {
            safeJoinCode = ride.getJoinCode();
        }

        var response = RideDto.RideResponse.builder()
                .id(ride.getId())
                .creatorId(ride.getCreatorId())
                .title(ride.getTitle())
                .description(ride.getDescription())
                .status(ride.getStatus())
                .privacy(ride.getPrivacy())
                .joinCode(safeJoinCode)
                .totalDistanceKm(ride.getTotalDistanceKm())
                .estimatedDurationMin(ride.getEstimatedDurationMin())
                .startLocationName(ride.getStartLocationName())
                .endLocationName(ride.getEndLocationName())
                .vehicleProfile(ride.getVehicleProfile())
                .imageUrl(ride.getImageUrl())
                .scheduledAt(ride.getScheduledAt())
                .participantCount((int) participantCount)
                .waypoints(waypointResponses)
                .createdAt(ride.getCreatedAt())
                .updatedAt(ride.getUpdatedAt())
                .build();
        response.setDepartureMode(ride.getDepartureMode());
        return response;
    }

    private String generateJoinCode() {
        SecureRandom random = new SecureRandom();
        byte[] bytes = new byte[8];
        String code;
        do {
            random.nextBytes(bytes);
            String encoded = Base58Encoder.encode(bytes);
            code = encoded.substring(0, Math.min(encoded.length(), 8));
        } while (rideRepository.findByJoinCode(code).isPresent());
        return code;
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
                        .isStopover(wp.getIsStopover())
                        .build())
                .collect(Collectors.toList());

        return new RideDto.RidePreviewResponse(
                ride.getId(),
                ride.getTitle(),
                ride.getDescription(),
                ride.getStartLocationName(),
                ride.getEndLocationName(),
                ride.getTotalDistanceKm(),
                waypointResponses
        );
    }

    @Transactional
    public RideDto.ParticipantResponse joinRideByCode(String joinCode, UUID userId) {
        Ride ride = rideRepository.findPrivateForJoin(joinCode)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Invalid join code"));
        if (!List.of("PLANNED", "PUBLISHED").contains(ride.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride is no longer accepting members");
        }

        Optional<RideParticipant> existingParticipant = participantRepository.findByRideIdAndUserId(ride.getId(), userId);
        if (existingParticipant.isPresent()) {
            if (!"ACCEPTED".equalsIgnoreCase(existingParticipant.get().getStatus())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Respond to your invitation or request a new invitation");
            }
            return mapToParticipantResponse(existingParticipant.get());
        }

        try {
            RideParticipant participant = RideParticipant.builder()
                    .rideId(ride.getId())
                    .userId(userId)
                    .role("RIDER")
                    .status("ACCEPTED")
                    .build();

            participant = participantRepository.saveAndFlush(participant);
            eventPublisher.publishParticipantJoined(ride.getId(), userId);
            
            return mapToParticipantResponse(participant);
        } catch (DataIntegrityViolationException e) {
            existingParticipant = participantRepository.findByRideIdAndUserId(ride.getId(), userId);
            if (existingParticipant.isPresent()) {
                return mapToParticipantResponse(existingParticipant.get());
            }
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Failed to join ride");
        }
    }

    private RideDto.ParticipantResponse mapToParticipantResponse(RideParticipant p) {
        return RideDto.ParticipantResponse.builder()
                .id(p.getId())
                .rideId(p.getRideId())
                .userId(p.getUserId())
                .role(p.getRole())
                .status(p.getStatus())
                .joinedAt(p.getJoinedAt())
                .build();
    }
}
