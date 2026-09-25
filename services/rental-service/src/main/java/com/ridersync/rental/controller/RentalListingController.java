package com.ridersync.rental.controller;

import com.ridersync.rental.domain.ListingStatus;
import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.dto.RentalListingPhotoDto;
import com.ridersync.rental.service.RentalListingService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rent")
public class RentalListingController {
    private final RentalListingService rentalListingService;

    public RentalListingController(RentalListingService rentalListingService) {
        this.rentalListingService = rentalListingService;
    }

    @PostMapping("/bikes")
    public ResponseEntity<RentalListingDto> createListing(@RequestBody RentalListingDto request, Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalListingService.createListing(request, userId));
    }

    @GetMapping("/bikes/nearby")
    public ResponseEntity<List<RentalListingDto>> getNearbyListings(
            @RequestParam double lat,
            @RequestParam double lon,
            @RequestParam(required = false) Double radius) {
        List<RentalListingDto> listings;
        if (radius != null && radius > 0) {
            listings = rentalListingService.findNearbyActiveListings(lon, lat, radius);
        } else {
            listings = rentalListingService.findAllActiveSortedByDistance(lon, lat);
        }
        return ResponseEntity.ok(listings);
    }

    @GetMapping("/bikes/{id}")
    public ResponseEntity<RentalListingDto> getListingById(@PathVariable UUID id) {
        return ResponseEntity.ok(rentalListingService.getListingById(id));
    }

    @GetMapping({"/my/listings", "/bikes/my/listings"})
    public ResponseEntity<List<RentalListingDto>> getMyListings(Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalListingService.getMyListings(userId));
    }

    @PatchMapping("/bikes/{id}")
    public ResponseEntity<RentalListingDto> updateListing(
            @PathVariable UUID id,
            @RequestBody RentalListingDto request,
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalListingService.updateListing(id, userId, request));
    }

    @PatchMapping("/bikes/{id}/status")
    public ResponseEntity<Void> updateListingStatus(
            @PathVariable UUID id,
            @RequestParam ListingStatus status,
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        rentalListingService.updateListingStatus(id, userId, status);
        return ResponseEntity.ok().build();
    }

    @DeleteMapping("/bikes/{id}")
    public ResponseEntity<Void> deleteListing(
            @PathVariable UUID id,
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        rentalListingService.deleteListing(id, userId);
        return ResponseEntity.noContent().build();
    }

    // ─── Photos Endpoints ─────────────────────────────────────────────────────────

    @GetMapping("/bikes/{id}/photos")
    public ResponseEntity<List<RentalListingPhotoDto>> getPhotos(@PathVariable UUID id) {
        return ResponseEntity.ok(rentalListingService.getPhotos(id));
    }

    @PostMapping("/bikes/{id}/photos")
    public ResponseEntity<RentalListingPhotoDto> addPhoto(
            @PathVariable UUID id,
            @RequestBody Map<String, Object> payload,
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        String mediaUrl = (String) payload.get("mediaUrl");
        Integer displayOrder = payload.get("displayOrder") != null ? ((Number) payload.get("displayOrder")).intValue() : null;
        return ResponseEntity.ok(rentalListingService.addPhoto(id, userId, mediaUrl, displayOrder));
    }

    @DeleteMapping("/bikes/{id}/photos/{photoId}")
    public ResponseEntity<Void> deletePhoto(
            @PathVariable UUID id,
            @PathVariable UUID photoId,
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        rentalListingService.deletePhoto(id, photoId, userId);
        return ResponseEntity.noContent().build();
    }

    @PatchMapping("/bikes/{id}/photos/reorder")
    public ResponseEntity<Void> reorderPhotos(
            @PathVariable UUID id,
            @RequestBody List<UUID> photoIds,
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        rentalListingService.reorderPhotos(id, userId, photoIds);
        return ResponseEntity.ok().build();
    }
}
