package com.ridersync.rental;

import com.ridersync.rental.domain.ListingStatus;
import com.ridersync.rental.domain.ListingType;
import com.ridersync.rental.domain.PricingUnit;
import com.ridersync.rental.domain.RentalListing;
import com.ridersync.rental.domain.Agency;
import com.ridersync.rental.repository.AgencyRepository;
import com.ridersync.rental.dto.BookingRequest;
import com.ridersync.rental.repository.RentalListingRepository;
import com.ridersync.rental.service.BookingService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;

import java.time.ZonedDateTime;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

public class ConcurrencyIntegrationTest extends AbstractIntegrationTest {

    @Autowired
    private BookingService bookingService;

    @Autowired
    private RentalListingRepository rentalListingRepository;

    @Autowired
    private AgencyRepository agencyRepository;

    @Test
    void testConcurrentBookings() throws InterruptedException {
        // Setup a real listing
        UUID ownerId = UUID.randomUUID();
        Agency agency = new Agency();
        agency.setOwnerUserId(ownerId);
        agency.setName("Concurrent booking test agency");
        agency = agencyRepository.save(agency);
        RentalListing listing = new RentalListing();
        listing.setId(UUID.randomUUID());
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
        listing.setDailyPrice(java.math.BigDecimal.valueOf(100.0));
        listing = rentalListingRepository.save(listing);

        UUID listingId = listing.getId();
        ExecutorService executor = Executors.newFixedThreadPool(2);
        CountDownLatch latch = new CountDownLatch(1);
        AtomicInteger successCount = new AtomicInteger(0);
        AtomicInteger conflictCount = new AtomicInteger(0);

        Runnable bookTask = () -> {
            try {
                latch.await();
                BookingRequest req = new BookingRequest();
                req.setListingId(listingId);
                req.setStartTime(ZonedDateTime.now().plusDays(1));
                req.setEndTime(ZonedDateTime.now().plusDays(2));
                req.setPricingUnit(PricingUnit.DAILY);
                
                bookingService.createBooking(req, UUID.randomUUID(), null);
                successCount.incrementAndGet();
            } catch (DataIntegrityViolationException e) {
                // Expected conflict from PostgreSQL EXCLUDE USING gist constraint
                conflictCount.incrementAndGet();
            } catch (Exception e) {
                e.printStackTrace();
            }
        };

        executor.submit(bookTask);
        executor.submit(bookTask);

        latch.countDown(); // Start both simultaneously
        executor.shutdown();
        
        assertTrue(executor.awaitTermination(30, TimeUnit.SECONDS), "Concurrent bookings must finish");

        assertEquals(1, successCount.get(), "Only one booking should succeed");
        assertTrue(conflictCount.get() >= 1, "At least one booking should fail due to overlapping range constraint");
    }
}
