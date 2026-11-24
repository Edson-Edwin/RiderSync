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
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.web.server.ResponseStatusException;
import java.util.Objects;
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

    static void requirePickupLead(Instant pickup, Clock clock) {
        if (pickup.isBefore(clock.instant().plus(MINIMUM_PICKUP_LEAD))) {
            throw new BookingFieldException(HttpStatus.BAD_REQUEST, "startTime",
                    "Choose a pickup time at least " + MINIMUM_PICKUP_LEAD.toMinutes() + " minutes from now.");
        }
    }

    @Transactional
    public BookingResponse createBooking(BookingRequest request, UUID renterUserId, String idempotencyKey) {
        if (request.getListingId() == null || request.getPricingUnit() == null) {
            throw new IllegalArgumentException("Listing and pricing unit are required");
        }
        if (request.getStartTime() == null) {
            throw new BookingFieldException(HttpStatus.BAD_REQUEST, "startTime", "Choose a pickup time.");
        }
        if (request.getEndTime() == null) {
            throw new BookingFieldException(HttpStatus.BAD_REQUEST, "endTime", "Choose a return time after pickup.");
        }
        // The range serializer writes six fractional digits. Compare, price, and return
        // the same instants that PostgreSQL preserves, including for pre-V12 bookings.
        Instant pickup = request.getStartTime().toInstant().truncatedTo(ChronoUnit.MICROS);
        Instant dropoff = request.getEndTime().toInstant().truncatedTo(ChronoUnit.MICROS);
        String renterName = request.getRenterName();
        if (renterName != null) {
            renterName = renterName.strip();
            if (renterName.codePointCount(0, renterName.length()) > 120 || renterName.codePoints().anyMatch(Character::isISOControl)) {
                throw new BookingFieldException(HttpStatus.BAD_REQUEST, "renterName", "Use a pickup name of at most 120 characters without control characters.");
            }
            if (renterName.isEmpty()) renterName = null;
        }
        var reviewed = request.getReviewedQuote();
        if (reviewed != null && (!"INR".equals(reviewed.currency()) || !ListingPublication.fitsRupeeAmount(reviewed.unitPrice())
                || !ListingPublication.fitsRupeeAmount(reviewed.totalAmount()))) {
            throw new BookingFieldException(HttpStatus.BAD_REQUEST, "reviewedQuote",
                    "Review a complete INR quote with positive amounts of up to two decimal places.");
        }
        String selection = reviewed==null || reviewed.pricingSelection()==null ? request.getPricingUnit().name() : reviewed.pricingSelection();
        if (!"ALL".equals(selection) && !request.getPricingUnit().name().equals(selection))
            throw new BookingFieldException(HttpStatus.BAD_REQUEST,"reviewedQuote","The pricing selection must match the reviewed billing unit.");
        if (idempotencyKey != null) {
            if (idempotencyKey.isBlank() || idempotencyKey.codePointCount(0, idempotencyKey.length()) > 255) {
                throw new BookingFieldException(HttpStatus.BAD_REQUEST, "idempotencyKey",
                        "Provide a nonblank booking retry key of at most 255 characters.");
            }
            bookingRepository.lockBookingIntent("rental-booking:" + renterUserId + ":" + idempotencyKey);
            Optional<Booking> existingBooking = bookingRepository.findByRenterUserIdAndIdempotencyKey(renterUserId, idempotencyKey);
            if (existingBooking.isPresent()) {
                Booking booking = existingBooking.get();
                var period = booking.getRentalPeriod();
                if (!Objects.equals(renterName, booking.getRenterName())
                        || !booking.getListing().getId().equals(request.getListingId())
                        || booking.getPricingUnit() != request.getPricingUnit()
                        || period.lower() == null || !pickup.equals(period.lower().toInstant())
                        || period.upper() == null || !dropoff.equals(period.upper().toInstant())) {
                    throw new BookingFieldException(HttpStatus.CONFLICT, "idempotencyKey",
                            "This retry key was used for different booking details. Check My Rentals before making a new request.");
                }
                verifyReviewedQuote(reviewed, booking);
                TripTerms.verify(request.getReviewedTermsKey(), booking.getRentalTerms(),
                        booking.getIncludedMileage(), booking.getFuelPolicy(), booking.getPickupHours());
                return toResponse(booking);
            }
        }

        if (!dropoff.isAfter(pickup)) {
            throw new BookingFieldException(HttpStatus.BAD_REQUEST, "endTime", "Choose a return time after pickup.");
        }
        // Serialize new reservations for one bike before their ranges reach the exclusion index.
        RentalListing listing = rentalListingRepository.findForUpdate(request.getListingId())
                .orElseThrow(() -> new IllegalArgumentException("Listing not found"));

        if (listing.getStatus() != ListingStatus.ACTIVE
                || (listing.getAgency() != null && listing.getAgency().getDeletedAt() != null)) {
            throw new IllegalStateException("Listing is not active");
        }
        rentalListingRepository.lockFleetUnit(listing.getId());
        requirePickupLead(pickup, clock);
        var pickupUtc = pickup.atZone(ZoneOffset.UTC);
        var returnUtc = dropoff.atZone(ZoneOffset.UTC);
        PickupScheduleService.requireAllowed(rentalListingRepository
                .pickupScheduleProblem(listing.getId(), pickupUtc, returnUtc).orElse(null));

        TripTerms.verify(request.getReviewedTermsKey(), listing.getRentalTerms(),
                listing.getIncludedMileage(), listing.getFuelPolicy(), listing.getPickupHours());
        Booking booking = new Booking();
        booking.setListing(listing);
        booking.setRenterUserId(renterUserId);
        booking.setRenterName(renterName);
        booking.setRentalPeriod(Range.closedOpen(pickupUtc, returnUtc));
        booking.setStatus(BookingStatus.PENDING);
        booking.setPaymentStatus(PaymentStatus.UNPAID);
        booking.setPricingUnit(request.getPricingUnit());
        
        var current = TripPricing.best(listing,selection,pickup,dropoff);
        if (reviewed!=null && (current==null || current.pricingUnit()!=request.getPricingUnit()
                || current.unitPrice().compareTo(reviewed.unitPrice())!=0 || current.totalAmount().compareTo(reviewed.totalAmount())!=0))
            throw new BookingQuoteChangedException(current);
        if (current==null) {
            if (!ListingPublication.fitsRupeeAmount(TripPricing.rate(listing,request.getPricingUnit())))
                throw new IllegalArgumentException("Pricing unit not supported for this listing");
            throw new BookingFieldException(HttpStatus.BAD_REQUEST,"endTime",
                    "This rental period exceeds the maximum booking amount. Choose a shorter period.");
        }
        booking.setUnitPrice(current.unitPrice());
        booking.setCurrency(current.currency());
        booking.setTotalAmount(current.totalAmount());
        booking.setIdempotencyKey(idempotencyKey);

        booking = bookingRepository.saveAndFlush(booking);

        saveOutboxEvent("booking", booking.getId().toString(), "BOOKING_CREATED",
                "{\"bookingId\":\"" + booking.getId() + "\",\"listingId\":\"" + listing.getId() + "\",\"renterUserId\":\"" + renterUserId + "\"}");

        return toResponse(booking);
    }
    
    private void verifyReviewedQuote(BookingRequest.ReviewedQuote reviewed, Booking booking) {
        if (reviewed == null) return; // Earlier reservation-only clients sent dates and pricing unit.
        if (!reviewed.currency().equals(booking.getCurrency()) || reviewed.unitPrice().compareTo(booking.getUnitPrice()) != 0
                || reviewed.totalAmount().compareTo(booking.getTotalAmount()) != 0) {
            throw new BookingFieldException(HttpStatus.CONFLICT, "reviewedQuote",
                    "The rental quote changed. Check your bookings and review the current rate and total before submitting again.");
        }
    }

    public BookingResponse toResponse(Booking booking) {
        BookingResponse res = new BookingResponse();
        res.setId(booking.getId());
        res.setListingId(booking.getListing().getId());
        res.setRenterUserId(booking.getRenterUserId());
        res.setStartTime(booking.pickupAtVenue());
        res.setEndTime(booking.returnAtVenue());
        res.setPickupTimeZone(booking.getPickupTimeZone());
        res.setStatus(booking.getStatus());
        res.setPaymentStatus(booking.getPaymentStatus());
        res.setPricingUnit(booking.getPricingUnit());
        res.setUnitPrice(booking.getUnitPrice());
        res.setTotalAmount(booking.getTotalAmount());
        res.setCurrency(booking.getCurrency());
        res.setBikeTitle(booking.getBikeTitle());
        res.setAgencyName(booking.getAgencyName());
        res.setPickupAddress(booking.getPickupAddress());
        res.setPickupInstructions(booking.getPickupInstructions());
        res.setPickupContact(booking.getPickupContact());
        res.setRentalTerms(booking.getRentalTerms());
        res.setIncludedMileage(booking.getIncludedMileage());
        res.setFuelPolicy(booking.getFuelPolicy());
        res.setPickupHours(booking.getPickupHours());
        res.setHistoricalDetailsAvailable(booking.isHistoricalDetailsAvailable());
        res.setRenterName(booking.getRenterName());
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
                    throw new BookingFieldException(HttpStatus.CONFLICT, "startTime",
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

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public BookingResponse getBooking(UUID id, UUID caller) {
        Booking booking = bookingRepository.findVisibleBooking(id, caller)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Booking not found."));
        BookingResponse response = toResponse(booking);
        response.setStatusHistory(bookingRepository.getHistory(id).stream()
                .map(entry -> new BookingResponse.StatusChange(BookingStatus.valueOf(entry.getStatus()), entry.getChangedAt()))
                .toList());
        return response;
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
