package com.ridersync.rides.controller;

import com.ridersync.rides.domain.RideLocationSnapshot;
import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.service.RideService;
import com.ridersync.rides.service.RideFieldException;
import com.fasterxml.jackson.databind.JsonMappingException;
import org.springframework.http.converter.HttpMessageNotReadableException;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rides")
public class RideController {

    private final RideService rideService;

    private final com.ridersync.rides.service.GroupLocationConsent locationConsent;

    public RideController(RideService rideService, com.ridersync.rides.service.GroupLocationConsent locationConsent) {
        this.rideService = rideService;
        this.locationConsent = locationConsent;
    }

    @ExceptionHandler(RideFieldException.class)
    public ResponseEntity<Map<String, String>> invalidRideField(RideFieldException ex) {
        return ResponseEntity.badRequest().body(Map.of("field", ex.getField(), "message", ex.getMessage()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, String>> unreadableRideField(HttpMessageNotReadableException ex) {
        if (ex.getMostSpecificCause() instanceof RideFieldException invalid) return invalidRideField(invalid);
        if (ex.getCause() instanceof JsonMappingException mapping) {
            for (var field : mapping.getPath()) {
                if ("sequence_order".equals(field.getFieldName())) {
                    return ResponseEntity.badRequest().body(Map.of("field", "waypoints", "message", RideDto.WaypointRequest.INVALID_ORDER));
                }
                if ("privacy".equals(field.getFieldName())) {
                    return ResponseEntity.badRequest().body(Map.of("field", "privacy", "message", RideDto.CreateRideRequest.INVALID_PRIVACY));
                }
                if ("scheduled_at".equals(field.getFieldName())) {
                    return ResponseEntity.badRequest().body(Map.of("field", "scheduled_at",
                            "message", "Use a departure date and time with a UTC offset."));
                }
                if ("departure_mode".equals(field.getFieldName())) {
                    return ResponseEntity.badRequest().body(Map.of("field", "departure_mode",
                            "message", "Choose IMMEDIATE or SCHEDULED for the departure mode."));
                }
            }
        }
        throw ex;
    }

    private static UUID parsePublicationKey(String value) {
        if (value == null) return null;
        try {
            UUID key = UUID.fromString(value);
            if (key.toString().equalsIgnoreCase(value)) return key;
        } catch (IllegalArgumentException ignored) {
            // Report malformed and noncanonical values through the same HTTP contract.
        }
        throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "Idempotency-Key must be a UUID.");
    }

    @PostMapping
    public ResponseEntity<RideDto.RideResponse> createRide(
            @AuthenticationPrincipal UUID userId,
            @RequestHeader(name = "Idempotency-Key", required = false) String publicationKey,
            jakarta.servlet.http.HttpServletRequest http,
            @RequestParam(name = "draft_revision",required = false) Long draftRevision,
            @RequestParam(name = "draft_request_id",required = false) UUID draftRequestId,
            @org.springframework.validation.annotation.Validated({jakarta.validation.groups.Default.class, RideDto.Create.class}) @RequestBody RideDto.CreateRideRequest request) {
        UUID key = parsePublicationKey(publicationKey);
        if (key != null) {
            if (http.getParameterMap().containsKey("draft_revision") != (draftRevision != null)
                    || http.getParameterMap().containsKey("draft_request_id") != (draftRequestId != null)) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "Provide both draft publication parameters.");
            }
            return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                    .body(rideService.createRide(userId, request, key, draftRevision, draftRequestId));
        }
        if (!http.getParameterMap().containsKey("draft_revision") && !http.getParameterMap().containsKey("draft_request_id")) {
            return ResponseEntity.ok(rideService.createRide(userId, request));
        }
        if (draftRevision == null || draftRequestId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "Provide both draft publication parameters.");
        }
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(rideService.createRide(userId, request, draftRevision, draftRequestId));
    }

    @GetMapping
    public ResponseEntity<?> getAllRides(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) Boolean mineOnly,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "") String search,
            @RequestParam(defaultValue = "all") String view,
            @RequestParam(defaultValue = "false") boolean paginate,
            @AuthenticationPrincipal UUID userId) {
        if (paginate) return ResponseEntity.ok(rideService.getRidePage(status, mineOnly, userId, page, limit, search, view));
        return ResponseEntity.ok(rideService.getAllRides(status, mineOnly, userId, page, limit, search, view));
    }

    @GetMapping("/stats/me")
    public ResponseEntity<Map<String,Object>> getMyStats(@AuthenticationPrincipal UUID userId) {
        return ResponseEntity.ok(rideService.getMyStats(userId));
    }

    @GetMapping("/{id}")
    public ResponseEntity<RideDto.RideResponse> getRideById(
            @PathVariable UUID id,
            @AuthenticationPrincipal UUID userId) {
        return ResponseEntity.ok(rideService.getRideById(id, userId));
    }

    @PutMapping("/{id}")
    public ResponseEntity<RideDto.RideResponse> updateRide(
            @PathVariable UUID id,
            @AuthenticationPrincipal UUID userId,
            @Valid @RequestBody RideDto.CreateRideRequest request) {
        return ResponseEntity.ok(rideService.updateRide(id, userId, request));
    }

    public record BriefingPatch(@jakarta.validation.constraints.NotNull java.time.ZonedDateTime expectedUpdatedAt,
                                @jakarta.validation.constraints.NotNull com.fasterxml.jackson.databind.JsonNode briefing) {}

    @org.springframework.web.bind.annotation.PatchMapping("/{id}/briefing")
    public ResponseEntity<RideDto.RideResponse> updateBriefing(@PathVariable UUID id, @AuthenticationPrincipal UUID userId,
                                                              @Valid @RequestBody BriefingPatch request) {
        return ResponseEntity.ok(rideService.updateBriefing(id,userId,request.expectedUpdatedAt(),request.briefing()));
    }

    public record DeparturePatch(@jakarta.validation.constraints.NotNull java.time.ZonedDateTime expectedUpdatedAt,
                                 @jakarta.validation.constraints.NotNull java.time.ZonedDateTime scheduledAt) {}

    @PatchMapping("/{id}/departure")
    public ResponseEntity<RideDto.RideResponse> updateDeparture(@PathVariable UUID id,
            @AuthenticationPrincipal UUID userId, @Valid @RequestBody DeparturePatch request) {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(rideService.updateDeparture(id, userId, request.expectedUpdatedAt(), request.scheduledAt()));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteRide(@PathVariable UUID id, @AuthenticationPrincipal UUID userId, org.springframework.security.core.Authentication authentication) {
        boolean isAdmin = authentication != null && authentication.getAuthorities().stream()
                .anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
        rideService.deleteRide(id, userId, isAdmin);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/join")
    public ResponseEntity<RideDto.ParticipantResponse> joinRide(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        return ResponseEntity.ok(rideService.joinRide(id, userId));
    }

    @PostMapping("/{id}/invite")
    public ResponseEntity<RideDto.ParticipantResponse> inviteUser(
            @PathVariable UUID id, 
            @AuthenticationPrincipal UUID userId,
            @RequestBody Map<String, String> payload) {
        String email = payload.get("email");
        if (email == null) {
            email = payload.get("invitee_email");
        }
        return ResponseEntity.ok(rideService.inviteUser(id, userId, email));
    }

    @GetMapping("/invitations/me")
    public ResponseEntity<List<RideDto.InvitationResponse>> getMyInvitations(@AuthenticationPrincipal UUID userId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore().cachePrivate())
                .body(rideService.getMyInvitations(userId));
    }

    @PostMapping("/{id}/leave")
    public ResponseEntity<Map<String, String>> leaveRide(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        rideService.leaveRide(id, userId);
        return ResponseEntity.ok(Map.of("message", "Successfully left the ride"));
    }

    @GetMapping("/code/{code}")
    public ResponseEntity<RideDto.RidePreviewResponse> getRideByJoinCode(@PathVariable String code) {
        return ResponseEntity.ok(rideService.getRideByJoinCode(code));
    }

    @PostMapping("/join-by-code/{code}")
    public ResponseEntity<RideDto.ParticipantResponse> joinRideByCode(
            @PathVariable String code, 
            @AuthenticationPrincipal UUID userId) {
        return ResponseEntity.ok(rideService.joinRideByCode(code, userId));
    }

    @GetMapping("/{id}/participants")
    public ResponseEntity<List<RideDto.ParticipantResponse>> getRideParticipants(
            @PathVariable UUID id,
            @AuthenticationPrincipal UUID userId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return ResponseEntity.ok(rideService.getRideParticipants(id,userId));
    }

    @GetMapping("/{id}/tracking-members")
    public ResponseEntity<List<UUID>> trackingMembers(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        return ResponseEntity.ok(rideService.trackingMembers(id, userId));
    }

    @GetMapping("/{id}/membership")
    public ResponseEntity<RideDto.RideMembershipResponse> getRideMembership(
            @PathVariable UUID id,
            @AuthenticationPrincipal UUID userId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return ResponseEntity.ok(rideService.getMembership(id, userId));
    }

    @PostMapping("/{id}/optimize")
    public ResponseEntity<RideDto.RideResponse> optimizeRideWaypoints(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return ResponseEntity.ok(rideService.optimizeRideWaypoints(id, userId));
    }

    @PostMapping("/{id}/start")
    public ResponseEntity<RideDto.RideResponse> startRide(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return ResponseEntity.ok(rideService.startRide(id, userId));
    }

    @PostMapping("/{id}/end")
    public ResponseEntity<RideDto.RideResponse> endRide(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return ResponseEntity.ok(rideService.endRide(id, userId));
    }

    @PostMapping("/{id}/participants/{participantUserId}/accept")
    public ResponseEntity<RideDto.ParticipantResponse> acceptParticipant(
            @PathVariable UUID id,
            @AuthenticationPrincipal UUID userId,
            @PathVariable UUID participantUserId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return ResponseEntity.ok(rideService.acceptParticipant(id, userId, participantUserId));
    }

    @PostMapping("/{id}/participants/{participantUserId}/reject")
    public ResponseEntity<RideDto.ParticipantResponse> rejectParticipant(
            @PathVariable UUID id,
            @AuthenticationPrincipal UUID userId,
            @PathVariable UUID participantUserId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return ResponseEntity.ok(rideService.rejectParticipant(id, userId, participantUserId));
    }

    @DeleteMapping("/{id}/participants/{participantUserId}")
    public ResponseEntity<Void> removeParticipant(
            @PathVariable UUID id,
            @AuthenticationPrincipal UUID userId,
            @PathVariable UUID participantUserId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        rideService.removeParticipant(id, userId, participantUserId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/locations")
    public ResponseEntity<RideLocationSnapshot> saveLocationSnapshot(
            @PathVariable UUID id,
            @AuthenticationPrincipal UUID userId,
            @RequestHeader(name="X-Ride-Sharing-Grant", required=false) UUID grant,
            @RequestBody Map<String, Object> payload) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        locationConsent.check(id,userId,grant);
        Double latitude = payload.get("latitude") instanceof Number ? ((Number) payload.get("latitude")).doubleValue() : null;
        Double longitude = payload.get("longitude") instanceof Number ? ((Number) payload.get("longitude")).doubleValue() : null;
        Double speedKmh = payload.get("speedKmh") instanceof Number ? ((Number) payload.get("speedKmh")).doubleValue() : null;
        Double heading = payload.get("heading") instanceof Number ? ((Number) payload.get("heading")).doubleValue() : null;

        java.time.ZonedDateTime observedAt = java.time.ZonedDateTime.now();
        if (payload.containsKey("timestamp")) {
            try { observedAt = java.time.ZonedDateTime.parse(payload.get("timestamp").toString()); }
            catch (RuntimeException invalid) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "Invalid location timestamp");
            }
        }
        return ResponseEntity.ok(rideService.saveLocationSnapshot(id, userId, latitude, longitude, speedKmh, heading, observedAt));
    }

    @GetMapping("/{id}/locations")
    public ResponseEntity<List<RideLocationSnapshot>> getRideLocationSnapshots(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        if (userId == null) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        if (!rideService.isRideMember(id, userId)) {
            throw new ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN, "Only ride members can view live location snapshots");
        }
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(rideService.getRideLocationSnapshots(id, userId));
    }
}
