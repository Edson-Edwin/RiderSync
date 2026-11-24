package com.ridersync.rental.service;

import com.ridersync.rental.dto.TripQuote;
import org.springframework.http.HttpStatus;

public class BookingQuoteChangedException extends BookingFieldException {
    private final TripQuote currentQuote;

    public BookingQuoteChangedException(TripQuote currentQuote) {
        super(HttpStatus.CONFLICT,"reviewedQuote",currentQuote==null
                ? "The selected rate is no longer available for these times. Review another rate or bike."
                : "The quote changed. Review the current rate and total before reserving.");
        this.currentQuote = currentQuote;
    }
    public TripQuote getCurrentQuote() { return currentQuote; }
}
