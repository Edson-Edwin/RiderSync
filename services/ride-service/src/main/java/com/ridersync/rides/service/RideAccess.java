package com.ridersync.rides.service;

import com.ridersync.rides.domain.Ride;
import com.ridersync.rides.domain.RideParticipant;
import com.ridersync.rides.repository.RideParticipantRepository;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;

final class RideAccess {
    private final RideParticipantRepository participantRepository;

    RideAccess(RideParticipantRepository participantRepository) {
        this.participantRepository = participantRepository;
    }

    static boolean isCreator(Ride ride, UUID userId) {
        return userId != null && userId.equals(ride.getCreatorId());
    }

    void ensureLeaderAccess(Ride ride, UUID userId) {
        if (!isCreator(ride, userId)) {
            RideParticipant participant = participantRepository.findByRideIdAndUserId(ride.getId(), userId)
                    .orElse(null);
            if (ride.getCreatorId() == null || participant == null || !"ACCEPTED".equals(participant.getStatus()) || !"CO_LEADER".equals(participant.getRole())) {
                throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the ride leader can manage this ride");
            }
        }
    }

    void ensureOwner(Ride ride, UUID userId) {
        if (!isCreator(ride, userId)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the ride owner can do this.");
    }
}
