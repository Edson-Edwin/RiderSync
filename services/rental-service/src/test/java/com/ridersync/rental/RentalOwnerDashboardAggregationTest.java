package com.ridersync.rental;

import com.ridersync.rental.domain.Booking;
import com.ridersync.rental.domain.BookingStatus;
import com.ridersync.rental.domain.ListingStatus;
import com.ridersync.rental.domain.RentalListing;
import com.ridersync.rental.dto.RentalOwnerDashboardDto;
import com.ridersync.rental.repository.AgencyRepository;
import com.ridersync.rental.repository.BookingRepository;
import com.ridersync.rental.repository.RentalListingRepository;
import com.ridersync.rental.repository.RentalOwnerRepository;
import com.ridersync.rental.service.RentalOwnerService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
public class RentalOwnerDashboardAggregationTest {

    @Mock
    private RentalOwnerRepository rentalOwnerRepository;

    @Mock
    private RentalListingRepository rentalListingRepository;

    @Mock
    private BookingRepository bookingRepository;

    @Mock
    private AgencyRepository agencyRepository;

    @InjectMocks
    private RentalOwnerService rentalOwnerService;

    @Test
    void testDashboardAggregation() {
        UUID ownerId = UUID.randomUUID();

        var totals = org.mockito.Mockito.mock(BookingRepository.OwnerTotals.class);
        when(bookingRepository.summarizeOwner(ownerId)).thenReturn(totals);
        when(totals.getPending()).thenReturn(2L);
        when(totals.getConfirmed()).thenReturn(1L);
        when(totals.getActive()).thenReturn(2L);
        when(totals.getActiveUnits()).thenReturn(2L);
        when(totals.getFleetUnits()).thenReturn(3L);
        when(totals.getCompleted()).thenReturn(5L);
        when(totals.getBookedValue()).thenReturn(BigDecimal.valueOf(45000));
        when(totals.getOutstandingAmount()).thenReturn(BigDecimal.valueOf(3000));
        List<RentalListing> listings = new java.util.ArrayList<>();
        for (int i=0; i<4; i++) {
            RentalListing listing = new RentalListing();
            listing.setId(UUID.randomUUID()); listing.setStatus(i<3 ? ListingStatus.ACTIVE : ListingStatus.INACTIVE);
            listings.add(listing);
        }

        when(bookingRepository.upcomingPickups(ownerId)).thenReturn(Collections.emptyList());
        when(bookingRepository.findTop5ByListingOwnerUserIdAndStatusInOrderByCreatedAtDesc(ownerId, List.of(BookingStatus.ACTIVE))).thenReturn(Collections.emptyList());
        when(rentalListingRepository.findByOwnerUserId(ownerId)).thenReturn(listings);
        when(bookingRepository.findPerformancePerListingByOwner(ownerId)).thenReturn(Collections.emptyList());

        RentalOwnerDashboardDto dashboard = rentalOwnerService.getDashboard(ownerId);

        assertNotNull(dashboard);
        assertEquals(3L, dashboard.getOverview().getTotalBikes());
        assertEquals(3L, dashboard.getOverview().getActiveListings());
        assertEquals(2L, dashboard.getOverview().getPendingBookings());
        assertEquals(BigDecimal.valueOf(45000), dashboard.getFinancialSummary().bookedValue());
        assertEquals(BigDecimal.valueOf(3000), dashboard.getOverview().getUnpaidAmount());
        assertEquals(66.7, dashboard.getOverview().getUtilizationRate()); // Four listings represent three physical units.

        // Verify alert generated for pending bookings
        assertFalse(dashboard.getAlerts().isEmpty());
        assertTrue(dashboard.getAlerts().stream().anyMatch(a -> a.getType().equals("URGENT")));
    }
}
