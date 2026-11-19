package com.ridersync.rides.controller;

import com.ridersync.rides.service.RideLeadershipService;
import com.ridersync.rides.service.RideLeadershipService.Leadership;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/{rideId}/leadership")
public class RideLeadershipController {
    private final RideLeadershipService leadership;
    public RideLeadershipController(RideLeadershipService leadership) { this.leadership = leadership; }

    public record Revision(@NotNull @PositiveOrZero Long revision) {}
    public record OfferRequest(@NotNull UUID userId, @NotNull RideLeadershipService.Role role, @NotNull @PositiveOrZero Long revision) {}
    public record RevokeRequest(@NotNull UUID userId, @NotNull @PositiveOrZero Long revision) {}

    @GetMapping
    public Leadership read(@PathVariable UUID rideId, @AuthenticationPrincipal UUID actor) {
        return leadership.read(rideId, actor);
    }

    @PostMapping("/offers")
    public Leadership offer(@PathVariable UUID rideId, @AuthenticationPrincipal UUID actor, @Valid @RequestBody OfferRequest request) {
        return leadership.offer(rideId, actor, request.userId(), request.role(), request.revision());
    }

    @PostMapping("/offers/{id}/{action:accept|decline|cancel}")
    public Leadership respond(@PathVariable UUID rideId, @PathVariable UUID id, @PathVariable String action,
                              @AuthenticationPrincipal UUID actor, @Valid @RequestBody Revision request) {
        return leadership.respond(rideId, actor, id, action, request.revision());
    }

    @PostMapping("/revoke")
    public Leadership revoke(@PathVariable UUID rideId, @AuthenticationPrincipal UUID actor, @Valid @RequestBody RevokeRequest request) {
        return leadership.revoke(rideId, actor, request.userId(), request.revision());
    }
}
