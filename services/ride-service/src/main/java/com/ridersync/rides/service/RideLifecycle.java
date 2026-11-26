package com.ridersync.rides.service;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.repository.RideParticipantRepository;
import com.ridersync.rides.repository.RideRepository;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.UUID;

final class RideLifecycle {
    private final RideRepository rideRepository;
    private final RideParticipantRepository participantRepository;
    private final RideAccess access;
    private final RideViews views;

    RideLifecycle(RideRepository rideRepository,
            RideParticipantRepository participantRepository,
            RideAccess access,
            RideViews views) {
        this.rideRepository = rideRepository;
        this.participantRepository = participantRepository;
        this.access = access;
        this.views = views;
    }

    static boolean isUnstarted(Ride ride) {
        return "PLANNED".equals(ride.getStatus()) || "PUBLISHED".equals(ride.getStatus());
    }

    RideDto.RideResponse startRide(UUID rideId, UUID userId) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findByIdWithWaypoints(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        access.ensureLeaderAccess(ride, userId);

        checkRollCallTransition(rideId, "ACTIVE");

        // Atomic conditional update — prevents two concurrent requests both starting the ride
        int updated = rideRepository.updateStatusConditional(
                rideId, "ACTIVE", List.of("PLANNED", "PUBLISHED"));
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride cannot be started from its current state");
        }
        ride.setStatus("ACTIVE"); // Keep in-memory state consistent for the response
        long participantCount = participantRepository.countByRideId(rideId);
        return views.mapToRideResponse(ride, userId, participantCount);
    }

    RideDto.RideResponse endRide(UUID rideId, UUID userId) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findByIdWithWaypoints(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        access.ensureLeaderAccess(ride, userId);

        checkRollCallTransition(rideId, "COMPLETED");

        // Atomic conditional update — prevents concurrent end requests
        int updated = rideRepository.updateStatusConditional(rideId, "COMPLETED", List.of("ACTIVE"));
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Ride is not currently active");
        }
        ride.setStatus("COMPLETED"); // Keep in-memory state consistent for the response
        long participantCount = participantRepository.countByRideId(rideId);
        return views.mapToRideResponse(ride, userId, participantCount);
    }

    RideDto.RideResponse updateRideStatus(UUID rideId, UUID userId, String status) {
        rideRepository.lockMembershipChanges(rideId, userId);
        Ride ride = rideRepository.findById(rideId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Ride not found"));

        access.ensureOwner(ride, userId);

        if ("CANCELLED".equals(ride.getStatus())) throw new ResponseStatusException(HttpStatus.CONFLICT,"A cancelled ride cannot be reopened.");
        String normalized = normalizeRideStatus(status);
        checkRollCallTransition(rideId, normalized);
        ride.setStatus(normalized);
        ride = rideRepository.save(ride);
        return views.mapToRideResponse(ride, userId);
    }

    private String normalizeRideStatus(String status) {
        if (status == null || status.isBlank()) return "PLANNED";
        String normalized = status.trim().toUpperCase();
        if ("PLANNED".equals(normalized) || "PUBLISHED".equals(normalized) || "ACTIVE".equals(normalized) || "COMPLETED".equals(normalized)) {
            return normalized;
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported ride status: " + status);
    }

    private void checkRollCallTransition(UUID rideId, String target) {
        rideRepository.rollCallTransitionIssue(rideId, target).ifPresent(message -> {
            throw new ResponseStatusException(HttpStatus.CONFLICT, message);
        });
    }
}
