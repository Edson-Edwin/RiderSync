package com.ridersync.rides.controller;

import com.ridersync.rides.service.RideRejoinService;
import com.ridersync.rides.service.RideRejoinService.Action;
import com.ridersync.rides.service.RideRejoinService.Snapshot;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/{rideId}/rejoin")
public class RideRejoinController {
    public record Request(@NotNull Action action, UUID userId, @Size(min=1,max=100) List<@NotNull UUID> userIds,
                          UUID waypointId, @NotNull @PositiveOrZero Long revision, @Size(max=400) String note) {}
    private final RideRejoinService rejoin;

    public RideRejoinController(RideRejoinService rejoin) { this.rejoin = rejoin; }

    @GetMapping
    public Snapshot read(@PathVariable UUID rideId, @AuthenticationPrincipal UUID user) {
        return rejoin.read(rideId,user);
    }

    @PostMapping("/actions")
    public Snapshot act(@PathVariable UUID rideId, @AuthenticationPrincipal UUID user, @Valid @RequestBody Request input) {
        return rejoin.act(rideId,user,input.action(),input.userId(),input.userIds(),input.waypointId(),input.revision(),input.note());
    }
}
