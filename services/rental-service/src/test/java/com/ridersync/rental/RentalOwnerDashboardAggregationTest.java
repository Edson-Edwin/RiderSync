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

        when(rentalListingRepository.countByOwnerUserId(ownerId)).thenReturn(4L);
        when(rentalListingRepository.countByOwnerUserIdAndStatus(ownerId, ListingStatus.ACTIVE)).thenReturn(3L);
        when(bookingRepository.countByListingOwnerUserIdAndStatus(ownerId, BookingStatus.PENDING)).thenReturn(2L);
        when(bookingRepository.countByListingOwnerUserIdAndStatus(ownerId, BookingStatus.CONFIRMED)).thenReturn(1L);
        when(bookingRepository.countByListingOwnerUserIdAndStatus(ownerId, BookingStatus.ACTIVE)).thenReturn(2L);
        when(bookingRepository.countByListingOwnerUserIdAndStatus(ownerId, BookingStatus.COMPLETED)).thenReturn(5L);
        when(bookingRepository.sumTotalRevenueByOwner(ownerId)).thenReturn(BigDecimal.valueOf(45000));
        when(bookingRepository.sumUnpaidAmountByOwner(ownerId)).thenReturn(BigDecimal.valueOf(3000));

        when(bookingRepository.findTop5ByListingOwnerUserIdAndStatusInOrderByCreatedAtDesc(ownerId, List.of(BookingStatus.PENDING, BookingStatus.CONFIRMED))).thenReturn(Collections.emptyList());
        when(bookingRepository.findTop5ByListingOwnerUserIdAndStatusInOrderByCreatedAtDesc(ownerId, List.of(BookingStatus.ACTIVE))).thenReturn(Collections.emptyList());
        when(rentalListingRepository.findByOwnerUserId(ownerId)).thenReturn(Collections.emptyList());
        when(bookingRepository.findPerformancePerListingByOwner(ownerId)).thenReturn(Collections.emptyList());

        RentalOwnerDashboardDto dashboard = rentalOwnerService.getDashboard(ownerId);

        assertNotNull(dashboard);
        assertEquals(4L, dashboard.getOverview().getTotalBikes());
        assertEquals(3L, dashboard.getOverview().getActiveListings());
        assertEquals(2L, dashboard.getOverview().getPendingBookings());
        assertEquals(BigDecimal.valueOf(45000), dashboard.getOverview().getTotalRevenue());
        assertEquals(BigDecimal.valueOf(3000), dashboard.getOverview().getUnpaidAmount());
        assertEquals(50.0, dashboard.getOverview().getUtilizationRate()); // 2 active / 4 total = 50%

        // Verify alert generated for pending bookings
        assertFalse(dashboard.getAlerts().isEmpty());
        assertTrue(dashboard.getAlerts().stream().anyMatch(a -> a.getType().equals("URGENT")));
    }
}
