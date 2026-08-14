package com.ridersync.rides.service;

import com.ridersync.rides.client.GraphHopperClient;
import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.domain.Waypoint;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.event.RideEventPublisher;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;
import com.ridersync.rides.repository.WaypointRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.dao.DataIntegrityViolationException;

import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import com.ridersync.rides.util.Base58Encoder;

@Service
public class RideService {

    private final RideRepository rideRepository;
    private final WaypointRepository waypointRepository;
    private final RideParticipantRepository participantRepository;
    private final GraphHopperClient graphHopperClient;
    private final RideEventPublisher eventPublisher;
    private final JspritOptimizerService optimizerService;

    public RideService(RideRepository rideRepository, WaypointRepository waypointRepository, RideParticipantRepository participantRepository, GraphHopperClient graphHopperClient, RideEventPublisher eventPublisher, JspritOptimizerService optimizerService) {
        this.rideRepository = rideRepository;
        this.waypointRepository = waypointRepository;
        this.participantRepository = participantRepository;
        this.graphHopperClient = graphHopperClient;
        this.eventPublisher = eventPublisher;
        this.optimizerService = optimizerService;
    }

    @Transactional
    public RideDto.RideResponse createRide(UUID creatorId, RideDto.CreateRideRequest request) {
        GraphHopperClient.RouteCalculationResult routeResult = graphHopperClient.calculateRoute(request.getWaypoints());

        String joinCode = null;
        UUID rideId = UUID.randomUUID();
        
        if ("PRIVATE".equalsIgnoreCase(request.getPrivacy())) {
            joinCode = generateDeterministicJoinCode(rideId);
        }

        Ride ride = Ride.builder()
                .id(rideId)
                .creatorId(creatorId)
                .title(request.getTitle())
                .description(request.getDescription())
                .status("PUBLISHED")
                .privacy(request.getPrivacy())
                .joinCode(joinCode)
                .startLocationName(request.getStartLocationName())
                .endLocationName(request.getEndLocationName())
                .totalDistanceKm(routeResult.getDistanceKm())
                .estimatedDurationMin(routeResult.getDurationMin())
                .build();

        ride = rideRepository.save(ride);

        for (RideDto.WaypointRequest wpReq : request.getWaypoints()) {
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

        // Creator automatically joins as LEADER
        RideParticipant creatorParticipant = RideParticipant.builder()
                .rideId(ride.getId())
                .userId(creatorId)
                .role("LEADER")
                .status("ACCEPTED")
                .build();
        participantRepository.save(creatorParticipant);

        eventPublisher.publishRideCreated(ride.getId(), creatorId, ride.getTitle());

        return mapToRideResponse(ride);
    }

    @Transactional(readOnly = true)
    public List<RideDto.RideResponse> getAllRides() {
        return rideRepository.findAll().stream()
                .map(this::mapToRideResponse)
                .collect(Collectors.toList());
    }

    @Transactional(readOnly = true)
    public RideDto.RideResponse getRideById(UUID rideId) {
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));
        return mapToRideResponse(ride);
    }

    @Transactional
    public RideDto.RideResponse updateRide(UUID rideId, UUID userId, RideDto.CreateRideRequest request) {
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!ride.getCreatorId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only ride creator can modify the ride");
        }

        GraphHopperClient.RouteCalculationResult routeResult = graphHopperClient.calculateRoute(request.getWaypoints());

        ride.setTitle(request.getTitle());
        ride.setDescription(request.getDescription());
        ride.setStartLocationName(request.getStartLocationName());
        ride.setEndLocationName(request.getEndLocationName());
        ride.setTotalDistanceKm(routeResult.getDistanceKm());
        ride.setEstimatedDurationMin(routeResult.getDurationMin());

        waypointRepository.deleteByRideId(rideId);
        ride.getWaypoints().clear();

        for (RideDto.WaypointRequest wpReq : request.getWaypoints()) {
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
        return mapToRideResponse(ride);
    }

    @Transactional
    public void deleteRide(UUID rideId, UUID userId) {
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!ride.getCreatorId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only ride creator can delete the ride");
        }

        rideRepository.delete(ride);
    }

    @Transactional
    public RideDto.RideResponse optimizeRideWaypoints(UUID rideId, UUID userId) {
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (!ride.getCreatorId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only ride creator can optimize the ride");
        }

        java.util.List<Waypoint> waypoints = new java.util.ArrayList<>(ride.getWaypoints());
        waypoints.sort(java.util.Comparator.comparingInt(Waypoint::getSequenceOrder));

        java.util.List<Waypoint> optimizedWaypoints = optimizerService.optimizeWaypoints(waypoints);

        // Recalculate true distance/time with new order
        java.util.List<RideDto.WaypointRequest> points = optimizedWaypoints.stream().map(wp -> {
            RideDto.WaypointRequest req = new RideDto.WaypointRequest();
            req.setLatitude(wp.getLatitude());
            req.setLongitude(wp.getLongitude());
            return req;
        }).collect(Collectors.toList());

        GraphHopperClient.RouteCalculationResult routeResult = graphHopperClient.calculateRoute(points);
        ride.setTotalDistanceKm(routeResult.getDistanceKm());
        ride.setEstimatedDurationMin(routeResult.getDurationMin());

        // Update sequence order
        for (Waypoint wp : optimizedWaypoints) {
            waypointRepository.save(wp);
        }

        ride = rideRepository.save(ride);
        return mapToRideResponse(ride);
    }

    @Transactional
    public RideDto.ParticipantResponse joinRide(UUID rideId, UUID userId) {
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (participantRepository.findByRideIdAndUserId(rideId, userId).isPresent()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Already a participant in this ride");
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
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        if (ride.getCreatorId().equals(userId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Creator cannot leave the ride. Delete the ride instead.");
        }

        participantRepository.deleteByRideIdAndUserId(rideId, userId);
    }

    @Transactional(readOnly = true)
    public List<RideDto.ParticipantResponse> getRideParticipants(UUID rideId) {
        return participantRepository.findByRideId(rideId).stream()
                .map(this::mapToParticipantResponse)
                .collect(Collectors.toList());
    }

    private RideDto.RideResponse mapToRideResponse(Ride ride) {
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

        return RideDto.RideResponse.builder()
                .id(ride.getId())
                .creatorId(ride.getCreatorId())
                .title(ride.getTitle())
                .description(ride.getDescription())
                .status(ride.getStatus())
                .privacy(ride.getPrivacy())
                .joinCode(ride.getJoinCode())
                .totalDistanceKm(ride.getTotalDistanceKm())
                .estimatedDurationMin(ride.getEstimatedDurationMin())
                .startLocationName(ride.getStartLocationName())
                .endLocationName(ride.getEndLocationName())
                .waypoints(waypointResponses)
                .createdAt(ride.getCreatedAt())
                .updatedAt(ride.getUpdatedAt())
                .build();
    }

    private String generateDeterministicJoinCode(UUID rideId) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            String salt = "RIDESYNC_SECURE_SALT_99";
            byte[] hash = digest.digest((rideId.toString() + salt).getBytes(StandardCharsets.UTF_8));
            byte[] truncated = Arrays.copyOf(hash, 8);
            String encoded = Base58Encoder.encode(truncated);
            return encoded.substring(0, Math.min(encoded.length(), 8));
        } catch (Exception e) {
            throw new RuntimeException("Failed to generate join code", e);
        }
    }

    @Transactional(readOnly = true)
    public RideDto.RidePreviewResponse getRideByJoinCode(String joinCode) {
        Ride ride = rideRepository.findByJoinCode(joinCode)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Invalid join code"));
        
        return new RideDto.RidePreviewResponse(
                ride.getId(),
                ride.getTitle(),
                ride.getDescription(),
                ride.getStartLocationName(),
                ride.getEndLocationName(),
                ride.getTotalDistanceKm()
        );
    }

    @Transactional
    public RideDto.ParticipantResponse joinRideByCode(String joinCode, UUID userId) {
        Ride ride = rideRepository.findByJoinCode(joinCode)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Invalid join code"));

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
            throw new ResponseStatusException(HttpStatus.CONFLICT, "User is already a participant of this ride");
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
