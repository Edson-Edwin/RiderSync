package com.ridersync.rides.controller;

import com.ridersync.rides.dto.RideDto;
import com.ridersync.rides.service.RideService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rides")
public class RideController {

    private final RideService rideService;

    public RideController(RideService rideService) {
        this.rideService = rideService;
    }

    @PostMapping
    public ResponseEntity<RideDto.RideResponse> createRide(
            @AuthenticationPrincipal UUID userId,
            @Valid @RequestBody RideDto.CreateRideRequest request) {
        return ResponseEntity.ok(rideService.createRide(userId, request));
    }

    @GetMapping
    public ResponseEntity<List<RideDto.RideResponse>> getAllRides() {
        return ResponseEntity.ok(rideService.getAllRides());
    }

    @GetMapping("/{id}")
    public ResponseEntity<RideDto.RideResponse> getRideById(@PathVariable UUID id) {
        return ResponseEntity.ok(rideService.getRideById(id));
    }

    @PutMapping("/{id}")
    public ResponseEntity<RideDto.RideResponse> updateRide(
            @PathVariable UUID id,
            @AuthenticationPrincipal UUID userId,
            @Valid @RequestBody RideDto.CreateRideRequest request) {
        return ResponseEntity.ok(rideService.updateRide(id, userId, request));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteRide(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        rideService.deleteRide(id, userId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/join")
    public ResponseEntity<RideDto.ParticipantResponse> joinRide(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        return ResponseEntity.ok(rideService.joinRide(id, userId));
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
    public ResponseEntity<List<RideDto.ParticipantResponse>> getRideParticipants(@PathVariable UUID id) {
        return ResponseEntity.ok(rideService.getRideParticipants(id));
    }

    @PostMapping("/{id}/optimize")
    public ResponseEntity<RideDto.RideResponse> optimizeRideWaypoints(@PathVariable UUID id, @AuthenticationPrincipal UUID userId) {
        return ResponseEntity.ok(rideService.optimizeRideWaypoints(id, userId));
    }
}
