package com.ridersync.rental.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;

/** All owner bookings across all dates, valued at their current booking and payment status. */
@JsonInclude(JsonInclude.Include.ALWAYS)
public record OwnerFinancialSummary(BigDecimal bookedValue, BigDecimal outstandingAmount, long unknownCurrencyBookings) {
    public OwnerFinancialSummary(BigDecimal bookedValue, BigDecimal outstandingAmount) { this(bookedValue, outstandingAmount, 0); }
    public String getCurrency() { return "INR"; }
    // Booking payment flags carry no transaction amount, settlement date or payout reference.
    public BigDecimal getCollectedAmount() { return null; }
    public BigDecimal getRefundedAmount() { return null; }
    public BigDecimal getPayoutAmount() { return null; }
}
