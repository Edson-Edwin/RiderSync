package com.ridersync.rental;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.repository.BookingRepository;
import com.ridersync.rental.service.BookingService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
public class BookingStateMachineTest {

    @Mock
    private BookingRepository bookingRepository;

    @Mock
    private com.ridersync.rental.repository.RentalListingRepository rentalListingRepository;

    @Mock
    private com.ridersync.rental.repository.OutboxEventRepository outboxEventRepository;

    @InjectMocks
    private BookingService bookingService;

    @Test
    void testValidTransition() {
        UUID bookingId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();

        Booking booking = new Booking();
        booking.setStatus(BookingStatus.PENDING);
        RentalListing listing = new RentalListing();
        listing.setOwnerUserId(ownerId);
        booking.setListing(listing);

        when(bookingRepository.findById(bookingId)).thenReturn(Optional.of(booking));
        when(bookingRepository.transitionStatus(bookingId, "PENDING", "CONFIRMED")).thenReturn(1);

        bookingService.updateBookingStatus(bookingId, ownerId, BookingStatus.CONFIRMED);

        verify(bookingRepository).transitionStatus(bookingId, "PENDING", "CONFIRMED");
    }

    @Test
    void testInvalidTransition() {
        UUID bookingId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();

        Booking booking = new Booking();
        booking.setStatus(BookingStatus.COMPLETED);
        RentalListing listing = new RentalListing();
        listing.setOwnerUserId(ownerId);
        booking.setListing(listing);

        when(bookingRepository.findById(bookingId)).thenReturn(Optional.of(booking));

        assertThrows(org.springframework.web.server.ResponseStatusException.class, () -> {
            bookingService.updateBookingStatus(bookingId, ownerId, BookingStatus.CONFIRMED);
        });
    }

    @Test
    void testSecurityExceptionWhenNotOwner() {
        UUID bookingId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID attackerId = UUID.randomUUID();

        Booking booking = new Booking();
        RentalListing listing = new RentalListing();
        listing.setOwnerUserId(ownerId);
        booking.setListing(listing);

        when(bookingRepository.findById(bookingId)).thenReturn(Optional.of(booking));

        assertThrows(SecurityException.class, () -> {
            bookingService.updateBookingStatus(bookingId, attackerId, BookingStatus.CONFIRMED);
        });
    }
}
