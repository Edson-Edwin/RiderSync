package com.ridersync.rental.controller;

import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.service.RentalListingService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rent/bikes")
public class RentalListingController {
    private final RentalListingService rentalListingService;

    public RentalListingController(RentalListingService rentalListingService) {
        this.rentalListingService = rentalListingService;
    }

    @PostMapping
    public ResponseEntity<RentalListingDto> createListing(@RequestBody RentalListingDto request, Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalListingService.createListing(request, userId));
    }

    @GetMapping("/nearby")
    public ResponseEntity<List<RentalListingDto>> getNearbyListings(@RequestParam double lat, @RequestParam double lon, @RequestParam double radius) {
        return ResponseEntity.ok(rentalListingService.findNearbyActiveListings(lon, lat, radius));
    }
}
