package com.ridersync.rides.service;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.repository.RideParticipantRepository;

import java.time.Clock;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

final class RideViews {
    private final RideParticipantRepository participantRepository;
    private final Clock clock;

    RideViews(RideParticipantRepository participantRepository,
            Clock clock) {
        this.participantRepository = participantRepository;
        this.clock = clock;
    }

    RideDto.RideResponse mapToRideResponse(Ride ride, UUID requesterId) {
        long count = participantRepository.countByRideId(ride.getId());
        return mapToRideResponse(ride, requesterId, count);
    }

    RideDto.RideResponse mapToRideResponse(Ride ride, UUID requesterId, long participantCount) {
        return mapToRideResponse(ride, requesterId, participantCount, scheduleClock());
    }

    RideDto.RideResponse mapToRideResponse(Ride ride, UUID requesterId, long participantCount, ZonedDateTime asOf) {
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
        response.setRouting(com.ridersync.rides.dto.RoutingDetails.saved(ride.getVehicleProfile(),ride.getRouteProvider()));
        response.setBriefing(ride.getBriefing());
        response.setDepartureMode(ride.getDepartureMode());
        response.setScheduleState(scheduleState(ride, asOf));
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

    ZonedDateTime scheduleClock() {
        return ZonedDateTime.now(clock).truncatedTo(ChronoUnit.MICROS);
    }

    static String scheduleState(Ride ride, ZonedDateTime asOf) {
        String status = ride.getStatus();
        if ("ACTIVE".equals(status) || "CANCELLED".equals(status) || "COMPLETED".equals(status)) return status;
        if (!RideLifecycle.isUnstarted(ride)) return "UNKNOWN";
        if (ride.getScheduledAt() != null) return ride.getScheduledAt().isAfter(asOf) ? "UPCOMING" : "OVERDUE";
        return "IMMEDIATE".equals(ride.getDepartureMode()) ? "IMMEDIATE" : "UNSCHEDULED";
    }

}
