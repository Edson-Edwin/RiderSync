package com.ridersync.rental;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.BookingRequest;
import com.ridersync.rental.repository.*;
import com.ridersync.rental.service.BookingService;
import java.time.*;
import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.api.Test;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;

class BookingPricingTest {
    @ParameterizedTest @CsvSource({"HOURLY,119,200", "DAILY,1500,200", "MONTHLY,44640,200", "HOURLY,60,100"})
    void roundsUpPartialBillingUnits(PricingUnit unit,long minutes,String expected) {
        var listing=new RentalListing(); listing.setId(UUID.randomUUID()); listing.setStatus(ListingStatus.ACTIVE);
        listing.setHourlyPrice(new BigDecimal("100")); listing.setDailyPrice(new BigDecimal("100")); listing.setMonthlyPrice(new BigDecimal("100"));
        var listings=mock(RentalListingRepository.class); var bookings=mock(BookingRepository.class);
        when(listings.findForUpdate(listing.getId())).thenReturn(Optional.of(listing));
        when(bookings.saveAndFlush(any())).thenAnswer(i->{Booking booking=i.getArgument(0);booking.setId(UUID.randomUUID());return booking;});
        var request=new BookingRequest(); request.setListingId(listing.getId()); request.setPricingUnit(unit);
        request.setStartTime(ZonedDateTime.parse("2026-11-01T10:00:00Z"));request.setEndTime(request.getStartTime().plusMinutes(minutes));
        var service=new BookingService(bookings,listings,mock(OutboxEventRepository.class),
                Clock.fixed(Instant.parse("2026-10-31T00:00:00Z"), ZoneOffset.UTC));
        assertEquals(0,new BigDecimal(expected).compareTo(service.createBooking(request,UUID.randomUUID(),null).getTotalAmount()));
    }
    @Test void rejectsEmptyPeriodsBeforeSaving() {
        var bookings=mock(BookingRepository.class);
        var request=new BookingRequest();request.setListingId(UUID.randomUUID());request.setPricingUnit(PricingUnit.DAILY);
        request.setStartTime(ZonedDateTime.now());request.setEndTime(request.getStartTime());
        var service=new BookingService(bookings,mock(RentalListingRepository.class),mock(OutboxEventRepository.class),
                Clock.fixed(Instant.parse("2026-10-31T00:00:00Z"), ZoneOffset.UTC));
        assertThrows(IllegalArgumentException.class,()->service.createBooking(request,UUID.randomUUID(),null));
        verifyNoInteractions(bookings);
    }
}
