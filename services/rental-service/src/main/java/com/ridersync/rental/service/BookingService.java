package com.ridersync.rental.service;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.BookingRequest;
import com.ridersync.rental.dto.BookingResponse;
import com.ridersync.rental.repository.BookingRepository;
import com.ridersync.rental.repository.OutboxEventRepository;
import com.ridersync.rental.repository.RentalListingRepository;
import io.hypersistence.utils.hibernate.type.range.Range;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import org.springframework.http.HttpStatus;
import java.util.Optional;
import java.util.UUID;

@Service
public class BookingService {

    private static final Duration MINIMUM_PICKUP_LEAD = Duration.ofMinutes(15);

    private final Clock clock;
    private final BookingRepository bookingRepository;
    private final RentalListingRepository rentalListingRepository;
    private final OutboxEventRepository outboxEventRepository;

    public BookingService(
            BookingRepository bookingRepository,
            RentalListingRepository rentalListingRepository,
            OutboxEventRepository outboxEventRepository,
            Clock clock) {
        this.clock = clock;
        this.bookingRepository = bookingRepository;
        this.rentalListingRepository = rentalListingRepository;
        this.outboxEventRepository = outboxEventRepository;
    }

    @Transactional
    public BookingResponse createBooking(BookingRequest request, UUID renterUserId, String idempotencyKey) {
        if (request.getListingId() == null || request.getPricingUnit() == null) {
            throw new IllegalArgumentException("Listing and pricing unit are required");
        }
        if (request.getStartTime() == null) {
            throw new BookingTimeException(HttpStatus.BAD_REQUEST, "startTime", "Choose a pickup time.");
        }
        if (request.getEndTime() == null || !request.getEndTime().isAfter(request.getStartTime())) {
            throw new BookingTimeException(HttpStatus.BAD_REQUEST, "endTime", "Choose a return time after pickup.");
        }
        if (idempotencyKey != null) {
            Optional<Booking> existingBooking = bookingRepository.findByIdempotencyKey(idempotencyKey);
            if (existingBooking.isPresent()) {
                Booking booking = existingBooking.get();
                if (!booking.getRenterUserId().equals(renterUserId)) {
                    throw new SecurityException("Idempotency key mismatch on user");
                }
                return toResponse(booking);
            }
        }

        if (request.getStartTime().toInstant().isBefore(clock.instant().plus(MINIMUM_PICKUP_LEAD))) {
            throw new BookingTimeException(HttpStatus.BAD_REQUEST, "startTime",
                    "Choose a pickup time at least " + MINIMUM_PICKUP_LEAD.toMinutes() + " minutes from now.");
        }

        RentalListing listing = rentalListingRepository.findById(request.getListingId())
                .orElseThrow(() -> new IllegalArgumentException("Listing not found"));

        if (listing.getStatus() != ListingStatus.ACTIVE) {
            throw new IllegalStateException("Listing is not active");
        }

        Booking booking = new Booking();
        booking.setListing(listing);
        booking.setRenterUserId(renterUserId);
        booking.setRentalPeriod(Range.closedOpen(request.getStartTime(), request.getEndTime()));
        booking.setStatus(BookingStatus.PENDING);
        booking.setPaymentStatus(PaymentStatus.UNPAID);
        booking.setPricingUnit(request.getPricingUnit());
        
        BigDecimal unitPrice = switch (request.getPricingUnit()) {
            case HOURLY -> listing.getHourlyPrice();
            case DAILY -> listing.getDailyPrice();
            case MONTHLY -> listing.getMonthlyPrice();
        };
        
        if (unitPrice == null || unitPrice.signum() <= 0) {
            throw new IllegalArgumentException("Pricing unit not supported for this listing");
        }
        
        booking.setUnitPrice(unitPrice);
        
        // A billing day is 24 hours; a billing month is 30 days, matching the quote.
        BigDecimal seconds = BigDecimal.valueOf(java.time.Duration.between(request.getStartTime().toInstant(), request.getEndTime().toInstant()).getSeconds())
                .add(BigDecimal.valueOf(java.time.Duration.between(request.getStartTime().toInstant(), request.getEndTime().toInstant()).getNano(), 9));
        long secondsPerUnit = switch (request.getPricingUnit()) {
            case HOURLY -> 3600L;
            case DAILY -> 86400L;
            case MONTHLY -> 30L * 86400L;
        };
        long duration = seconds.divide(BigDecimal.valueOf(secondsPerUnit), 0, java.math.RoundingMode.CEILING).longValueExact();
        
        booking.setTotalAmount(unitPrice.multiply(BigDecimal.valueOf(Math.max(1, duration))));
        booking.setIdempotencyKey(idempotencyKey);

        booking = bookingRepository.saveAndFlush(booking);

        saveOutboxEvent("booking", booking.getId().toString(), "BOOKING_CREATED",
                "{\"bookingId\":\"" + booking.getId() + "\",\"listingId\":\"" + listing.getId() + "\",\"renterUserId\":\"" + renterUserId + "\"}");

        return toResponse(booking);
    }
    
    public BookingResponse toResponse(Booking booking) {
        BookingResponse res = new BookingResponse();
        res.setId(booking.getId());
        res.setListingId(booking.getListing().getId());
        res.setRenterUserId(booking.getRenterUserId());
        res.setStartTime(booking.getRentalPeriod().lower());
        res.setEndTime(booking.getRentalPeriod().upper());
        res.setStatus(booking.getStatus());
        res.setPaymentStatus(booking.getPaymentStatus());
        res.setPricingUnit(booking.getPricingUnit());
        res.setUnitPrice(booking.getUnitPrice());
        res.setTotalAmount(booking.getTotalAmount());
        return res;
    }

    @Transactional
    public void updateBookingStatus(UUID bookingId, UUID callerUserId, BookingStatus newStatus) {
        Booking booking = bookingRepository.findById(bookingId)
                .orElseThrow(() -> new IllegalArgumentException("Booking not found"));
        
        boolean isOwner = booking.getListing() != null && booking.getListing().getOwnerUserId() != null && booking.getListing().getOwnerUserId().equals(callerUserId);
        boolean isRenter = booking.getRenterUserId() != null && booking.getRenterUserId().equals(callerUserId);

        if (!isOwner && (!isRenter || newStatus != BookingStatus.CANCELLED)) {
            throw new SecurityException("Only the bike owner (or renter for cancellation) can update booking status");
        }

        // Validate state machine transitions
        switch (newStatus) {
            case CONFIRMED:
                if (booking.getStatus() != BookingStatus.PENDING) throw transitionConflict();
                // Read the clock after acquiring the lock. Another writer may hold it past pickup.
                var pickup = bookingRepository.lockPickupForConfirmation(bookingId).orElseThrow(this::transitionConflict);
                if (!pickup.isAfter(clock.instant())) {
                    throw new BookingTimeException(HttpStatus.CONFLICT, "startTime",
                            "Pickup time has passed. Ask the renter to choose a new pickup time.");
                }
                break;
            case EXPIRED:
                if (booking.getStatus() != BookingStatus.PENDING) throw transitionConflict();
                break;
            case ACTIVE:
                if (booking.getStatus() != BookingStatus.CONFIRMED) throw transitionConflict();
                break;
            case COMPLETED:
                if (booking.getStatus() != BookingStatus.ACTIVE) throw transitionConflict();
                break;
            case CANCELLED:
                if (booking.getStatus() != BookingStatus.PENDING && booking.getStatus() != BookingStatus.CONFIRMED) {
                    throw transitionConflict();
                }
                break;
            default:
                throw new IllegalArgumentException("Unknown status: " + newStatus);
        }

        // PostgreSQL rechecks the expected state after waiting for a concurrent writer.
        // Only the winning transition may publish an outbox event.
        if (bookingRepository.transitionStatus(bookingId, booking.getStatus().name(), newStatus.name()) != 1) {
            throw transitionConflict();
        }

        saveOutboxEvent("booking", bookingId.toString(), "BOOKING_STATUS_CHANGED",
                "{\"bookingId\":\"" + bookingId + "\",\"newStatus\":\"" + newStatus + "\"}");
    }

    private org.springframework.web.server.ResponseStatusException transitionConflict() {
        return new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.CONFLICT, "Booking changed. Refresh its current status before trying again.");
    }

    @Transactional(readOnly = true)
    public java.util.List<BookingResponse> getMyBookings(UUID renterUserId) {
        return bookingRepository.findByRenterUserId(renterUserId).stream()
                .map(this::toResponse)
                .collect(java.util.stream.Collectors.toList());
    }

    private void saveOutboxEvent(String aggregateType, String aggregateId, String eventType, String payload) {
        OutboxEvent event = new OutboxEvent();
        event.setAggregateType(aggregateType);
        event.setAggregateId(aggregateId);
        event.setEventType(eventType);
        event.setPayload(payload);
        outboxEventRepository.save(event);
    }
}
