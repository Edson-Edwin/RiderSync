package com.ridersync.rental;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.BookingRequest;
import com.ridersync.rental.repository.*;
import com.ridersync.rental.service.BookingFieldException;
import com.ridersync.rental.service.BookingService;
import io.hypersistence.utils.hibernate.type.range.Range;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

public class ReviewedRentalQuoteTest {
    private final RentalListingRepository listings=mock(RentalListingRepository.class);
    private final BookingRepository bookings=mock(BookingRepository.class);
    private final OutboxEventRepository outbox=mock(OutboxEventRepository.class);
    private final BookingService service=new BookingService(bookings,listings,outbox,
            Clock.fixed(Instant.parse("2026-07-01T01:00:00Z"),ZoneOffset.UTC));
    private final UUID renter=UUID.randomUUID();
    private final RentalListing listing=new RentalListing();
    private final BookingRequest request=new BookingRequest();

    public ReviewedRentalQuoteTest() {
        listing.setId(UUID.randomUUID());
        listing.setStatus(ListingStatus.ACTIVE);
        listing.setHourlyPrice(new BigDecimal("0.10"));
        request.setListingId(listing.getId());
        request.setPricingUnit(PricingUnit.HOURLY);
        request.setStartTime(ZonedDateTime.parse("2026-07-03T10:00:00Z"));
        request.setEndTime(request.getStartTime().plusHours(3));
        when(listings.findForUpdate(listing.getId())).thenReturn(Optional.of(listing));
        when(bookings.saveAndFlush(any())).thenAnswer(call->{
            Booking booking=call.getArgument(0);
            booking.setId(UUID.randomUUID());
            return booking;
        });
    }

    @Test public void exactReviewedRupeesCreateOnlyAnUnpaidReservation() throws Exception {
        request.setReviewedQuote(new ObjectMapper().readValue(
                "{\"currency\":\"INR\",\"unitPrice\":\"0.10\",\"totalAmount\":\"0.30\"}",BookingRequest.ReviewedQuote.class));
        var booked=service.createBooking(request,renter,"first");
        assertEquals(new BigDecimal("0.30"),booked.getTotalAmount());
        assertEquals("INR",booked.getCurrency());
        assertEquals(PaymentStatus.UNPAID,booked.getPaymentStatus());
        assertFalse(booked.isOnlinePaymentAvailable());
        assertEquals("NO_TRANSACTION_RECORD",booked.getPaymentEvidence());
    }

    @Test public void changedQuoteRequiresReviewAndDoesNotReserve() {
        request.setReviewedQuote(new BookingRequest.ReviewedQuote("INR",new BigDecimal("0.10"),new BigDecimal("0.30")));
        listing.setHourlyPrice(new BigDecimal("0.11"));
        var problem=assertThrows(BookingFieldException.class,()->service.createBooking(request,renter,"review"));
        assertEquals("reviewedQuote",problem.getField());
        assertEquals(HttpStatus.CONFLICT,problem.getStatus());
        verify(bookings,never()).saveAndFlush(any());
        verifyNoInteractions(outbox);
    }

    @Test public void changedPickupHoursRequireNewReviewBeforeBooking() {
        var reviewed = new com.ridersync.rental.dto.RentalListingDto();
        reviewed.setPickupHours("Saturday 7–9 am IST");
        request.setReviewedTermsKey(reviewed.getTermsKey());
        listing.setPickupHours("Saturday 4–6 pm IST");
        var problem = assertThrows(BookingFieldException.class, () -> service.createBooking(request, renter, null));
        assertEquals("reviewedTermsKey", problem.getField());
        assertEquals(HttpStatus.CONFLICT, problem.getStatus());
        verify(bookings, never()).saveAndFlush(any());
        reviewed.setPickupHours(listing.getPickupHours());
        request.setReviewedTermsKey(reviewed.getTermsKey());
        assertNotNull(service.createBooking(request, renter, null).getId());
    }

    @Test public void rejectsSubPaiseAndOutOfRangeBookingTotals() {
        request.setReviewedQuote(new BookingRequest.ReviewedQuote("INR",new BigDecimal("0.001"),new BigDecimal("0.30")));
        assertEquals(HttpStatus.BAD_REQUEST,assertThrows(BookingFieldException.class,()->service.createBooking(request,renter,null)).getStatus());
        request.setReviewedQuote(null);
        listing.setHourlyPrice(new BigDecimal("99999999.99"));
        assertEquals("endTime",assertThrows(BookingFieldException.class,()->service.createBooking(request,renter,null)).getField());
        verify(bookings,never()).saveAndFlush(any());
    }

    @Test public void retryUsesStoredQuoteAndDoesNotInventHistoricalCurrency() {
        var existing=new Booking();
        existing.setId(UUID.randomUUID()); existing.setListing(listing); existing.setPricingUnit(PricingUnit.HOURLY);
        existing.setRentalPeriod(Range.closedOpen(request.getStartTime(),request.getEndTime()));
        existing.setUnitPrice(new BigDecimal("0.10")); existing.setTotalAmount(new BigDecimal("0.30"));
        when(bookings.findByRenterUserIdAndIdempotencyKey(renter,"retry")).thenReturn(Optional.of(existing));
        assertNull(service.createBooking(request,renter,"retry").getCurrency());
        existing.setCurrency("INR");
        request.setReviewedQuote(new BookingRequest.ReviewedQuote("INR",new BigDecimal("0.1"),new BigDecimal("0.3")));
        listing.setHourlyPrice(new BigDecimal("500"));
        org.springframework.test.util.ReflectionTestUtils.setField(existing,"pickupTimeZone","Asia/Kolkata");
        org.springframework.test.util.ReflectionTestUtils.setField(existing,"pickupOffsetSeconds",19800);
        org.springframework.test.util.ReflectionTestUtils.setField(existing,"returnOffsetSeconds",19800);
        var replay=service.createBooking(request,renter,"retry");
        assertEquals(existing.getId(),replay.getId());
        assertEquals("Asia/Kolkata",replay.getPickupTimeZone());
        assertEquals(request.getStartTime().toInstant(),replay.getStartTime().toInstant());
        assertEquals(request.getEndTime().toInstant(),replay.getEndTime().toInstant());
        assertEquals(ZoneOffset.ofHoursMinutes(5,30),replay.getStartTime().getOffset());
        var json = new ObjectMapper().registerModule(new com.fasterxml.jackson.datatype.jsr310.JavaTimeModule())
                .disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .setTimeZone(java.util.TimeZone.getTimeZone("UTC")).valueToTree(replay);
        assertEquals("2026-07-03T15:30:00+05:30",json.path("startTime").asText());
        request.setReviewedQuote(new BookingRequest.ReviewedQuote("INR",new BigDecimal("500"),new BigDecimal("1500")));
        assertEquals(HttpStatus.CONFLICT,assertThrows(BookingFieldException.class,()->service.createBooking(request,renter,"retry")).getStatus());
        verify(listings,never()).findForUpdate(any());
        verify(listings,never()).pickupScheduleProblem(any(),any(),any());
        verify(bookings,never()).saveAndFlush(any());
    }
}
