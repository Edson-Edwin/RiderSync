package com.ridersync.rental.controller;

import com.ridersync.rental.domain.BookingStatus;
import com.ridersync.rental.dto.BookingRequest;
import com.ridersync.rental.dto.BookingResponse;
import com.ridersync.rental.service.BookingService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rent/bookings")
public class BookingController {
    private final BookingService bookingService;

    public BookingController(BookingService bookingService) {
        this.bookingService = bookingService;
    }

    @PostMapping
    public ResponseEntity<BookingResponse> createBooking(
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestBody BookingRequest request, 
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(bookingService.createBooking(request, userId, idempotencyKey));
    }

    @PatchMapping("/{bookingId}/status")
    public ResponseEntity<Void> updateStatus(
            @PathVariable UUID bookingId,
            @RequestParam BookingStatus status,
            Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        bookingService.updateBookingStatus(bookingId, userId, status);
        return ResponseEntity.ok().build();
    }

    @GetMapping("/{bookingId}")
    public ResponseEntity<BookingResponse> getBooking(@PathVariable UUID bookingId, Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(bookingService.getBooking(bookingId, userId));
    }

    @GetMapping("/me")
    public ResponseEntity<java.util.List<BookingResponse>> getMyBookings(Authentication authentication) {
        UUID userId = UUID.fromString(authentication.getName());
        return ResponseEntity.ok(bookingService.getMyBookings(userId));
    }
}
