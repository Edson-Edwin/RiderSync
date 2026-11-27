package com.ridersync.auth.controller;

import com.ridersync.auth.domain.User;
import com.ridersync.auth.service.ManualSosService;
import com.ridersync.auth.service.ManualSosService.Incident;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
public class SosController {
    private final ManualSosService service;

    public SosController(ManualSosService service) {
        this.service = service;
    }

    public record Request(UUID requestId, List<UUID> contactIds) {}
    public record Status(String status) {}
    public record Attempt(String status, String composerOutcome) {}
    public record Acknowledgment(String token) {}

    @PostMapping("/users/me/sos")
    public ResponseEntity<Incident> create(@AuthenticationPrincipal User user, @RequestBody Request request) {
        return state(service.create(user.getId(), request.requestId(), request.contactIds()));
    }

    @GetMapping("/users/me/sos")
    public ResponseEntity<Incident> latest(@AuthenticationPrincipal User user) {
        var incident = service.latest(user.getId());
        return incident == null ? ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build() : state(incident);
    }

    @PostMapping("/users/me/sos/{id}/close")
    public ResponseEntity<Incident> close(@AuthenticationPrincipal User user, @PathVariable UUID id,
                                         @RequestBody Status request) {
        return state(service.close(user.getId(), id, request.status()));
    }

    @PostMapping("/users/me/sos/{id}/recipients/{receiptId}/attempt")
    public ResponseEntity<Incident> attempt(@AuthenticationPrincipal User user, @PathVariable UUID id,
            @PathVariable UUID receiptId, @RequestBody Attempt request) {
        return state(service.attempt(user.getId(), id, receiptId, request.status(), request.composerOutcome()));
    }

    @PostMapping("/auth/sos/ack")
    public ResponseEntity<Void> acknowledge(@RequestBody(required = false) Acknowledgment request) {
        boolean acknowledged = service.acknowledge(request == null ? null : request.token());
        return ResponseEntity.status(acknowledged ? 204 : 410).cacheControl(CacheControl.noStore()).build();
    }

    private static ResponseEntity<Incident> state(Incident incident) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(incident);
    }
}
