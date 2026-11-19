package com.ridersync.rental.dto;

import com.ridersync.rental.domain.PricingUnit;
import java.time.ZonedDateTime;
import java.util.UUID;

public class BookingRequest {
    private UUID listingId;
    private ZonedDateTime startTime;
    private ZonedDateTime endTime;
    private PricingUnit pricingUnit;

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
