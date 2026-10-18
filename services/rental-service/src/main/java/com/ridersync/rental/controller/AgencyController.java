package com.ridersync.rental.controller;

import com.ridersync.rental.dto.AgencyDto;
import com.ridersync.rental.service.AgencyService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rent/agencies")
public class AgencyController {
    private final AgencyService agencyService;

    public AgencyController(AgencyService agencyService) {
        this.agencyService = agencyService;
    }

    @PostMapping
    public ResponseEntity<AgencyDto> createAgency(@RequestBody AgencyDto request, Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(agencyService.createAgency(request, userId));
    }

    @GetMapping("/me")
    public ResponseEntity<AgencyDto> getMyAgency(Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        AgencyDto agency = agencyService.getMyAgency(userId);
        return agency != null ? ResponseEntity.ok(agency) : ResponseEntity.notFound().build();
    }

    @PatchMapping("/me")
    public ResponseEntity<AgencyDto> updateAgency(@RequestBody AgencyDto request, Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(agencyService.updateAgency(request, userId));
    }

    @DeleteMapping("/me")
    public ResponseEntity<Void> deleteMyAgency(Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        agencyService.deleteMyAgency(userId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/nearby")
    public ResponseEntity<List<AgencyDto>> getNearbyAgencies(
            @RequestParam double lat,
            @RequestParam double lon,
            @RequestParam(defaultValue = "10000") double radius) {
        return ResponseEntity.ok(agencyService.findNearbyAgencies(lon, lat, radius));
    }

    @GetMapping("/{id}")
    public ResponseEntity<AgencyDto> getAgencyById(@PathVariable UUID id) {
        return ResponseEntity.ok(agencyService.getAgencyById(id));
    }

    @GetMapping("/{id}/bikes")
    public ResponseEntity<?> getAgencyBikes(@PathVariable UUID id, @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "24") int limit, @RequestParam(defaultValue = "false") boolean paginate) {
        if (paginate) return ResponseEntity.ok(agencyService.getActiveListingsPage(id, page, limit));
        return ResponseEntity.ok(agencyService.getActiveListings(id, page, limit));
    }
}
