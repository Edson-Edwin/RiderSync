package com.ridersync.rides.controller;

import com.ridersync.rides.service.GroupLocationConsent;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/rides/{ride}/group-sharing")
public class GroupLocationConsentController {
    private final GroupLocationConsent consent;

    public GroupLocationConsentController(GroupLocationConsent consent) {
        this.consent = consent;
    }

    public record Start(UUID requestId, Integer durationMinutes) {}

    @PostMapping
    public ResponseEntity<GroupLocationConsent.Grant> start(@PathVariable UUID ride, @AuthenticationPrincipal UUID user, @RequestBody Start request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(consent.start(ride,user,request.requestId(),request.durationMinutes()));
    }

    @GetMapping("/{grant}")
    public ResponseEntity<Void> check(@PathVariable UUID ride, @PathVariable UUID grant, @AuthenticationPrincipal UUID user) {
        consent.check(ride,user,grant);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @DeleteMapping("/{grant}")
    public ResponseEntity<Void> stop(@PathVariable UUID ride, @PathVariable UUID grant, @AuthenticationPrincipal UUID user) {
        consent.stop(ride,user,grant);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @GetMapping("/senders")
    public ResponseEntity<List<GroupLocationConsent.Sender>> senders(@PathVariable UUID ride, @AuthenticationPrincipal UUID user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(consent.senders(ride,user));
    }
}
