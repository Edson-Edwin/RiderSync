package com.ridersync.rides.service;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.repository.RideParticipantRepository;

import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

final class RideViews {
    private final RideParticipantRepository participantRepository;

    RideViews(RideParticipantRepository participantRepository) {
        this.participantRepository = participantRepository;
    }

    RideDto.RideResponse mapToRideResponse(Ride ride, UUID requesterId) {
        long count = participantRepository.countByRideId(ride.getId());
        return mapToRideResponse(ride, requesterId, count);
    }

    static List<RideDto.WaypointResponse> waypoints(Ride ride) {
        return ride.getWaypoints().stream()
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
    }

    RideDto.RideResponse mapToRideResponse(Ride ride, UUID requesterId, long participantCount) {
        return mapToRideResponse(ride, requesterId, participantCount, waypoints(ride));
    }

    RideDto.RideResponse mapToRideResponse(Ride ride, UUID requesterId, long participantCount,
                                           List<RideDto.WaypointResponse> stops) {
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
                .waypoints(stops)
                .createdAt(ride.getCreatedAt())
                .updatedAt(ride.getUpdatedAt())
                .build();
        response.setBriefing(ride.getBriefing());
        response.setDepartureMode(ride.getDepartureMode());
        return response;
    }

    RideDto.ParticipantResponse mapToParticipantResponse(RideParticipant p) {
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
