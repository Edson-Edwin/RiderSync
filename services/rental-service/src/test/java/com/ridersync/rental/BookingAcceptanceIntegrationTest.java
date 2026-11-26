package com.ridersync.rental;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.BookingRequest;
import com.ridersync.rental.repository.*;
import com.ridersync.rental.service.BookingService;
import java.math.BigDecimal;
import java.time.ZonedDateTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import static org.junit.jupiter.api.Assertions.*;

class BookingAcceptanceIntegrationTest extends AbstractIntegrationTest {
    @Autowired BookingService service;
    @Autowired RentalListingRepository listings;
    @Autowired AgencyRepository agencies;
    @Autowired BookingRepository bookings;

    private BookingRequest request(BigDecimal price) {
        UUID owner = UUID.randomUUID();
        Agency agency = new Agency();
        agency.setOwnerUserId(owner);
        agency.setName("Acceptance test agency");
        agency = agencies.save(agency);
        RentalListing listing = new RentalListing();
        listing.setId(UUID.randomUUID());
        listing.setMotorcycleId(UUID.randomUUID());
        listing.setOwnerUserId(owner);
        listing.setAgency(agency);
        listing.setListingType(ListingType.AGENCY);
        listing.setHasRentalPermission(true);
        listing.setStatus(ListingStatus.ACTIVE);
        listing.setMake("Honda");
        listing.setModel("CB350");
        listing.setYear(2025);
        var pickup = new org.locationtech.jts.geom.GeometryFactory()
                .createPoint(new org.locationtech.jts.geom.Coordinate(76.26, 9.93));
        pickup.setSRID(4326);
        listing.setLocation(pickup);
        listing.setHourlyPrice(new BigDecimal("150"));
        listing.setDailyPrice(price);
        listing = listings.save(listing);
        BookingRequest request = new BookingRequest();
        request.setListingId(listing.getId());
        request.setPricingUnit(PricingUnit.DAILY);
        request.setStartTime(ZonedDateTime.now().plusDays(10));
        request.setEndTime(request.getStartTime().plusDays(1));
        return request;
    }

    @Test void repeatedIdentityReturnsOnePersistedReservation() {
        BookingRequest request = request(new BigDecimal("500"));
        UUID renter = UUID.randomUUID();
        String key = UUID.randomUUID().toString();
        long before = bookings.count();
        var first = service.createBooking(request, renter, key);
        var retry = service.createBooking(request, renter, key);
        assertEquals(first.getId(), retry.getId());
        assertEquals(before + 1, bookings.count());
        assertEquals(first.getId(), bookings.findByRenterUserIdAndIdempotencyKey(renter, key).orElseThrow().getId());
    }

    @Test void anotherAccountCannotReplayReservationIdentity() {
        BookingRequest request = request(new BigDecimal("500"));
        UUID renter = UUID.randomUUID();
        String key = UUID.randomUUID().toString();
        var first = service.createBooking(request, renter, key);
        long count = bookings.count();
        // The other renter has an independent key but the bike is already booked.
        assertThrows(org.springframework.dao.DataIntegrityViolationException.class,
                () -> service.createBooking(request, UUID.randomUUID(), key));
        assertEquals(count, bookings.count());
        assertEquals(renter, bookings.findById(first.getId()).orElseThrow().getRenterUserId());
    }

    @ParameterizedTest @NullSource @ValueSource(strings = {"0", "-1"})
    void invalidPriceCannotCreateReservation(String price) {
        UUID renter = UUID.randomUUID();
        String key = UUID.randomUUID().toString();
        long count = bookings.count();
        if (price == null) {
            // An hourly-only bike is publishable, but cannot be booked by the day.
            BookingRequest request = request(null);
            assertThrows(IllegalArgumentException.class,
                    () -> service.createBooking(request, renter, key));
        } else {
            // The publication constraint rejects a non-positive rate before booking.
            assertThrows(org.springframework.dao.DataIntegrityViolationException.class,
                    () -> request(new BigDecimal(price)));
        }
        assertEquals(count, bookings.count());
        assertTrue(bookings.findByRenterUserIdAndIdempotencyKey(renter, key).isEmpty());
    }
}
