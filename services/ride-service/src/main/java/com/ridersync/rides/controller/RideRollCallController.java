package com.ridersync.rides.controller;

import com.ridersync.rides.service.RideRollCallService;
import com.ridersync.rides.service.RideRollCallService.Action;
import com.ridersync.rides.service.RideRollCallService.Snapshot;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/{rideId}/roll-call")
public class RideRollCallController {
    public record Request(@NotNull Action action, @NotNull @PositiveOrZero Long revision, UUID userId,
                          @Size(max=400) String note, @Size(max=80) String checkpointName) {}
    private final RideRollCallService rollCall;
    public RideRollCallController(RideRollCallService rollCall) { this.rollCall = rollCall; }

    @GetMapping
    public Snapshot read(@PathVariable UUID rideId, @AuthenticationPrincipal UUID userId) {
        return rollCall.read(rideId, userId);
    }

    @PostMapping("/actions")
    public Snapshot act(@PathVariable UUID rideId, @AuthenticationPrincipal UUID userId, @Valid @RequestBody Request request) {
        return rollCall.act(rideId, userId, request.action(), request.revision(), request.userId(), request.note(), request.checkpointName());
    }
}
