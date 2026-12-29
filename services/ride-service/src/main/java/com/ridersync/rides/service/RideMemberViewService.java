package com.ridersync.rides.service;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.ridersync.rides.dto.RideDto;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RideMemberViewService {
    private final RideService rides;
    private final RideLeadershipService leadership;
    private final RideRollCallService rollCall;

    public RideMemberViewService(RideService rides, RideLeadershipService leadership, RideRollCallService rollCall) {
        this.rides = rides;
        this.leadership = leadership;
        this.rollCall = rollCall;
    }

    public record MemberView(RideDto.RideResponse ride, RideDto.RideMembershipResponse membership,
                             RideLeadershipService.Leadership leadership,
                             @JsonProperty("roll_call") RideRollCallService.Snapshot rollCall) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public MemberView read(UUID rideId, UUID viewer) {
        // Leadership requires a signed-in creator or accepted member even on public rides.
        // Keep the other three reads in that authorization snapshot.
        var roles = leadership.read(rideId, viewer);
        return new MemberView(rides.getRideById(rideId, viewer), rides.getMembership(rideId, viewer),
                roles, rollCall.read(rideId, viewer));
    }
}
