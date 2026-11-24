package com.ridersync.rental.dto;

import com.ridersync.rental.domain.PricingUnit;
import java.time.ZonedDateTime;
import java.math.BigDecimal;
import java.util.UUID;

public class BookingRequest {
    private UUID listingId;
    private ZonedDateTime startTime;
    private ZonedDateTime endTime;
    private PricingUnit pricingUnit;

    public record ReviewedQuote(String currency, BigDecimal unitPrice, BigDecimal totalAmount, String pricingSelection) {
        public ReviewedQuote(String currency, BigDecimal unitPrice, BigDecimal totalAmount) {
            this(currency,unitPrice,totalAmount,null);
        }
    }
    private ReviewedQuote reviewedQuote;
    public ReviewedQuote getReviewedQuote() { return reviewedQuote; }
    public void setReviewedQuote(ReviewedQuote reviewedQuote) { this.reviewedQuote = reviewedQuote; }

    private String reviewedTermsKey;
    public String getReviewedTermsKey() { return reviewedTermsKey; }
    public void setReviewedTermsKey(String value) { this.reviewedTermsKey = value; }

    private String renterName;
    public String getRenterName() { return renterName; }
    public void setRenterName(String renterName) { this.renterName = renterName; }

    public UUID getListingId() { return listingId; }
    public void setListingId(UUID listingId) { this.listingId = listingId; }
    public ZonedDateTime getStartTime() { return startTime; }
    public void setStartTime(ZonedDateTime startTime) { this.startTime = startTime; }
    public ZonedDateTime getEndTime() { return endTime; }
    public void setEndTime(ZonedDateTime endTime) { this.endTime = endTime; }
    public PricingUnit getPricingUnit() { return pricingUnit; }
    public void setPricingUnit(PricingUnit pricingUnit) { this.pricingUnit = pricingUnit; }
}
