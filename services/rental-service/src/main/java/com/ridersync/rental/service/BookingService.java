package com.ridersync.rental.service;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.BookingRequest;
import com.ridersync.rental.dto.BookingResponse;
import com.ridersync.rental.repository.BookingRepository;
import com.ridersync.rental.repository.RentalListingRepository;
import io.hypersistence.utils.hibernate.type.range.Range;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;

@Service
public class BookingService {

    private final BookingRepository bookingRepository;
    private final RentalListingRepository rentalListingRepository;

    public BookingService(BookingRepository bookingRepository, RentalListingRepository rentalListingRepository) {
        this.bookingRepository = bookingRepository;
        this.rentalListingRepository = rentalListingRepository;
    }

    @Transactional
    public BookingResponse createBooking(BookingRequest request, UUID renterUserId, String idempotencyKey) {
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
        
        if (unitPrice == null) {
            throw new IllegalArgumentException("Pricing unit not supported for this listing");
        }
        
        booking.setUnitPrice(unitPrice);
        
        long duration = switch (request.getPricingUnit()) {
            case HOURLY -> ChronoUnit.HOURS.between(request.getStartTime(), request.getEndTime());
            case DAILY -> ChronoUnit.DAYS.between(request.getStartTime(), request.getEndTime());
            case MONTHLY -> ChronoUnit.MONTHS.between(request.getStartTime(), request.getEndTime());
        };
        
        booking.setTotalAmount(unitPrice.multiply(BigDecimal.valueOf(Math.max(1, duration))));
        booking.setIdempotencyKey(idempotencyKey);

        booking = bookingRepository.saveAndFlush(booking);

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
    public void updateBookingStatus(UUID bookingId, UUID ownerUserId, BookingStatus newStatus) {
        Booking booking = bookingRepository.findById(bookingId)
                .orElseThrow(() -> new IllegalArgumentException("Booking not found"));
        
        if (!booking.getListing().getOwnerUserId().equals(ownerUserId)) {
            throw new SecurityException("Only owner can update status");
        }

        // Validate state machine transitions
        switch (newStatus) {
            case CONFIRMED:
            case EXPIRED:
                if (booking.getStatus() != BookingStatus.PENDING) throw new IllegalStateException("Invalid transition");
                break;
            case ACTIVE:
                if (booking.getStatus() != BookingStatus.CONFIRMED) throw new IllegalStateException("Invalid transition");
                break;
            case COMPLETED:
                if (booking.getStatus() != BookingStatus.ACTIVE) throw new IllegalStateException("Invalid transition");
                break;
            case CANCELLED:
                if (booking.getStatus() != BookingStatus.PENDING && booking.getStatus() != BookingStatus.CONFIRMED) {
                    throw new IllegalStateException("Invalid transition");
                }
                break;
            default:
                throw new IllegalArgumentException("Unknown status");
        }

        booking.setStatus(newStatus);
        bookingRepository.save(booking);
    }

    @Transactional(readOnly = true)
    public java.util.List<BookingResponse> getMyBookings(UUID renterUserId) {
        return bookingRepository.findByRenterUserId(renterUserId).stream()
                .map(this::toResponse)
                .collect(java.util.stream.Collectors.toList());
    }
}
