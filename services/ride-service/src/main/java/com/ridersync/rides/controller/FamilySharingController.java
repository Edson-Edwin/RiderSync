package com.ridersync.rides.controller;

import com.ridersync.rides.service.FamilySharingService;
import com.ridersync.rides.service.FamilySharingService.*;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides")
public class FamilySharingController {
    private final FamilySharingService service;
    public FamilySharingController(FamilySharingService service) { this.service = service; }

    public record Start(UUID requestId, List<String> viewerEmails, Integer durationMinutes) {}
    public record Fix(Double latitude, Double longitude, Instant measuredAt) {}

    @PostMapping("/{rideId}/family-sharing")
    public ResponseEntity<OwnerSession> start(@PathVariable UUID rideId, @AuthenticationPrincipal UUID user, @RequestBody Start input) {
        return data(service.start(rideId,user,input.requestId(),input.viewerEmails(),input.durationMinutes()));
    }
    @GetMapping("/{rideId}/family-sharing")
    public ResponseEntity<OwnerSession> current(@PathVariable UUID rideId, @AuthenticationPrincipal UUID user) {
        var current = service.current(rideId,user);
        return current == null ? empty() : data(current);
    }
    @PutMapping("/{rideId}/family-sharing/{sessionId}/point")
    public ResponseEntity<Void> report(@PathVariable UUID rideId, @PathVariable UUID sessionId, @AuthenticationPrincipal UUID user,
                                       @RequestBody Fix input) {
        service.report(rideId,sessionId,user,input.latitude(),input.longitude(),input.measuredAt());
        return empty();
    }
    @DeleteMapping("/{rideId}/family-sharing/{sessionId}")
    public ResponseEntity<Void> stop(@PathVariable UUID rideId, @PathVariable UUID sessionId, @AuthenticationPrincipal UUID user) {
        service.stop(rideId,sessionId,user); return empty();
    }
    @DeleteMapping("/{rideId}/family-sharing/{sessionId}/viewers/{viewerId}")
    public ResponseEntity<Void> revoke(@PathVariable UUID rideId, @PathVariable UUID sessionId, @PathVariable UUID viewerId,
                                       @AuthenticationPrincipal UUID user) {
        service.revoke(rideId,sessionId,user,viewerId); return empty();
    }
    @GetMapping("/family-shares")
    public ResponseEntity<List<Invitation>> invitations(@AuthenticationPrincipal UUID user) {
        return data(service.invitations(user));
    }
    @GetMapping("/family-shares/{sessionId}")
    public ResponseEntity<SharedLocation> view(@PathVariable UUID sessionId, @AuthenticationPrincipal UUID user) {
        return data(service.view(sessionId,user));
    }
    private static <T> ResponseEntity<T> data(T value) { return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value); }
    private static <T> ResponseEntity<T> empty() { return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build(); }
}
