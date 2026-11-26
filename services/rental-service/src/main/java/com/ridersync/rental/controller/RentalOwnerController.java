package com.ridersync.rental.controller;

import com.ridersync.rental.domain.BookingStatus;
import com.ridersync.rental.dto.*;
import com.ridersync.rental.service.RentalOwnerService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rent/owner")
public class RentalOwnerController {

    private final RentalOwnerService rentalOwnerService;

    public RentalOwnerController(RentalOwnerService rentalOwnerService) {
        this.rentalOwnerService = rentalOwnerService;
    }

    @GetMapping("/status")
    public ResponseEntity<RentalOwnerDto> getOwnerStatus(Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalOwnerService.getOwnerStatus(userId));
    }

    @PostMapping("/onboard")
    public ResponseEntity<RentalOwnerDto> onboard(
            @Valid @RequestBody RentalOwnerOnboardRequest request,
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalOwnerService.onboard(userId, request));
    }

    @GetMapping("/dashboard")
    public ResponseEntity<RentalOwnerDashboardDto> getDashboard(Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalOwnerService.getDashboard(userId));
    }

    @GetMapping("/bookings")
    public ResponseEntity<List<BookingOwnerDto>> getBookings(
            @RequestParam(required = false) BookingStatus status,
            @RequestParam(required = false) UUID listingId,
            @RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="50") int size,@RequestParam(required=false) String after,
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalOwnerService.getOwnerBookings(userId, status, listingId,page,size,after));
    }

    @GetMapping("/calendar")
    public ResponseEntity<List<OwnerCalendarDto>> getCalendar(@RequestParam(defaultValue="0") int page,@RequestParam(defaultValue="50") int size,@RequestParam(required=false) String after,Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalOwnerService.getOwnerCalendar(userId,page,size,after));
    }

    @GetMapping("/analytics")
    public ResponseEntity<RentalOwnerAnalyticsDto> getAnalytics(Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(rentalOwnerService.getOwnerAnalytics(userId));
    }
}
