package com.ridersync.rental;

import com.ridersync.rental.domain.BookingStatus;
import com.ridersync.rental.domain.ListingStatus;
import com.ridersync.rental.domain.ListingType;
import com.ridersync.rental.domain.PaymentStatus;
import com.ridersync.rental.domain.PricingUnit;
import com.ridersync.rental.domain.RentalListing;
import com.ridersync.rental.domain.Agency;
import com.ridersync.rental.repository.AgencyRepository;
import com.ridersync.rental.repository.BookingRepository;
import com.ridersync.rental.dto.BookingRequest;
import com.ridersync.rental.repository.RentalListingRepository;
import com.ridersync.rental.service.BookingService;
import com.ridersync.rental.service.FleetAvailabilityService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

public class ConcurrencyIntegrationTest extends AbstractIntegrationTest {

    @Autowired
    private BookingService bookingService;

    @Autowired
    private RentalListingRepository rentalListingRepository;

    @Autowired
    private AgencyRepository agencyRepository;

    @Autowired
    private BookingRepository bookings;

    @Autowired
    private FleetAvailabilityService availability;

    @Test
    void testConcurrentBookings() throws InterruptedException, ExecutionException {
        // Setup a real listing
        UUID ownerId = UUID.randomUUID();
        Agency agency = new Agency();
        agency.setOwnerUserId(ownerId);
        agency.setName("Concurrent booking test agency");
        agency = agencyRepository.save(agency);
        RentalListing listing = new RentalListing();
        listing.setMotorcycleId(UUID.randomUUID());
        listing.setOwnerUserId(ownerId);
        listing.setAgency(agency);
        listing.setListingType(ListingType.AGENCY);
        listing.setHasRentalPermission(true);
        listing.setMake("Honda"); listing.setModel("CB"); listing.setYear(2020);
        listing.setStatus(ListingStatus.ACTIVE);
        var pickup = new org.locationtech.jts.geom.GeometryFactory().createPoint(new org.locationtech.jts.geom.Coordinate(76,9));
        pickup.setSRID(4326);
        listing.setLocation(pickup);
        listing.setDailyPrice(new BigDecimal("100.25"));
        listing = rentalListingRepository.save(listing);

        UUID listingId = listing.getId();
        var start = ZonedDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS).plusDays(1);
        var end = start.plusDays(1);
        assertTrue(availability.available(listingId, start.toInstant(), end.toInstant()));

        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch latch = new CountDownLatch(1);
        AtomicInteger successCount = new AtomicInteger(0);
        AtomicInteger conflictCount = new AtomicInteger(0);

        Callable<Void> bookTask = () -> {
            latch.await();
            try {
                BookingRequest req = new BookingRequest();
                req.setListingId(listingId);
                req.setStartTime(start);
                req.setEndTime(end);
                req.setPricingUnit(PricingUnit.DAILY);

                bookingService.createBooking(req, UUID.randomUUID(), null);
                successCount.incrementAndGet();
            } catch (DataIntegrityViolationException e) {
                assertEquals("23P01", assertInstanceOf(SQLException.class, e.getMostSpecificCause()).getSQLState());
                conflictCount.incrementAndGet();
            }
            return null;
        };

        try {
            var first = executor.submit(bookTask);
            var second = executor.submit(bookTask);
            latch.countDown();
            executor.shutdown();
            assertTrue(executor.awaitTermination(30, TimeUnit.SECONDS), "Concurrent bookings must finish");
            first.get();
            second.get();
        } finally {
            executor.shutdownNow();
        }

        assertEquals(1, successCount.get(), "Only one booking should succeed");
        assertEquals(1, conflictCount.get(), "One overlapping booking should be rejected");
        var saved = bookings.findByListingId(listingId);
        assertEquals(1, saved.size());
        var booking = saved.getFirst();
        var period = booking.getRentalPeriod();
        assertEquals(start.toInstant(), period.lower().toInstant());
        assertEquals(end.toInstant(), period.upper().toInstant());
        assertTrue(period.isLowerBoundClosed());
        assertFalse(period.isUpperBoundClosed());
        assertEquals(BookingStatus.PENDING, booking.getStatus());
        assertEquals(PaymentStatus.UNPAID, booking.getPaymentStatus());
        assertEquals("INR", booking.getCurrency());
        assertEquals(new BigDecimal("100.25"), booking.getTotalAmount());
        assertFalse(availability.available(listingId, start.toInstant(), end.toInstant()));
        assertTrue(availability.available(listingId, end.toInstant(), end.plusDays(1).toInstant()));
    }
}
