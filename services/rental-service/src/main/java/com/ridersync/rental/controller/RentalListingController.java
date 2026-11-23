package com.ridersync.rental.controller;

import com.ridersync.rental.domain.ListingStatus;
import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.dto.RentalListingPhotoDto;
import com.ridersync.rental.service.RentalListingService;
import com.ridersync.rental.service.RentalTripSearch;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import org.springframework.http.CacheControl;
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

    private final RentalTripSearch tripSearch;

    public RentalListingController(RentalListingService rentalListingService, RentalTripSearch tripSearch) {
        this.rentalListingService = rentalListingService;
        this.tripSearch = tripSearch;
    }

    private static UUID viewerId(Authentication auth) {
        return auth == null ? null : UUID.fromString(auth.getName());
    }

    @PostMapping("/bikes")
    public ResponseEntity<RentalListingDto> createListing(@RequestBody RentalListingDto request, Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalListingService.createListing(request, userId));
    }

    @GetMapping("/bikes/nearby")
    public ResponseEntity<?> getNearbyListings(
            @RequestParam double lat, @RequestParam double lon,
            @RequestParam(defaultValue = "0") double radius,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "50") int limit,
            @RequestParam(defaultValue = "ALL") String pricing,
            @RequestParam(defaultValue = "distance") String sort,
            @RequestParam(defaultValue = "false") boolean paginate,
            @RequestParam(required=false) String startTime, @RequestParam(required=false) String endTime) {
        if (startTime!=null || endTime!=null) {
            var results = tripSearch.find(lon,lat,radius,page,limit,pricing,sort,tripTime(startTime),tripTime(endTime));
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(paginate ? results : results.data());
        }
        if (paginate) return ResponseEntity.ok(rentalListingService.findActivePageWithTotal(lon,lat,radius,page,limit,pricing,sort));
        return ResponseEntity.ok(rentalListingService.findActivePage(lon,lat,radius,page,limit,pricing,sort));
    }

    private static Instant tripTime(String value) {
        if (value!=null && !value.isBlank()) {
            try { return OffsetDateTime.parse(value).toInstant(); } catch (DateTimeParseException ignored) { }
        }
        throw new IllegalArgumentException("Supply both pickup and return times with UTC offsets.");
    }

    @GetMapping("/bikes/{id}")
    public ResponseEntity<RentalListingDto> getListingById(@PathVariable UUID id, Authentication authentication) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(rentalListingService.getListingById(id, viewerId(authentication)));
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
    public ResponseEntity<List<RentalListingPhotoDto>> getPhotos(@PathVariable UUID id, Authentication authentication) {
        return ResponseEntity.ok(rentalListingService.getPhotos(id, viewerId(authentication)));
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
