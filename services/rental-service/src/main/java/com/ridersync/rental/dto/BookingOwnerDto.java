package com.ridersync.rental.dto;

import com.ridersync.rental.domain.BookingStatus;
import com.ridersync.rental.domain.PaymentStatus;
import com.ridersync.rental.domain.PricingUnit;

import java.math.BigDecimal;
import java.time.ZonedDateTime;
import java.util.UUID;

public class BookingOwnerDto {
    private UUID id;
    private UUID listingId;
    private String bikeTitle;
    private String primaryImageUrl;
    private UUID renterUserId;
    @com.fasterxml.jackson.databind.annotation.JsonSerialize(using = BookingTimeSerializer.class)
    private ZonedDateTime startTime;
    @com.fasterxml.jackson.databind.annotation.JsonSerialize(using = BookingTimeSerializer.class)
    private ZonedDateTime endTime;
    private String pickupTimeZone;
    private BookingStatus status;
    private PaymentStatus paymentStatus;
    private PricingUnit pricingUnit;
    private BigDecimal unitPrice;
    private BigDecimal totalAmount;
    private String currency;
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.ALWAYS)
    public String getCurrency() { return currency; }
    public void setCurrency(String currency) { this.currency = currency; }
    public boolean isOnlinePaymentAvailable() { return false; }
    public String getPaymentEvidence() { return "NO_TRANSACTION_RECORD"; }
    private ZonedDateTime createdAt;

    public BookingOwnerDto() {}

    private String renterName;
    public String getRenterName() { return renterName; }
    public void setRenterName(String renterName) { this.renterName = renterName; }

    public String getCursor() { return BookingCursor.encode(createdAt,id); }

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public UUID getListingId() { return listingId; }
    public void setListingId(UUID listingId) { this.listingId = listingId; }

    public String getBikeTitle() { return bikeTitle; }
    public void setBikeTitle(String bikeTitle) { this.bikeTitle = bikeTitle; }

    public String getPrimaryImageUrl() { return primaryImageUrl; }
    public void setPrimaryImageUrl(String primaryImageUrl) { this.primaryImageUrl = primaryImageUrl; }

    public UUID getRenterUserId() { return renterUserId; }
    public void setRenterUserId(UUID renterUserId) { this.renterUserId = renterUserId; }

    public ZonedDateTime getStartTime() { return startTime; }
    public void setStartTime(ZonedDateTime startTime) { this.startTime = startTime; }

    public ZonedDateTime getEndTime() { return endTime; }
    public void setEndTime(ZonedDateTime endTime) { this.endTime = endTime; }

    public BookingStatus getStatus() { return status; }
    public void setStatus(BookingStatus status) { this.status = status; }

    public PaymentStatus getPaymentStatus() { return paymentStatus; }
    public void setPaymentStatus(PaymentStatus paymentStatus) { this.paymentStatus = paymentStatus; }

    public PricingUnit getPricingUnit() { return pricingUnit; }
    public void setPricingUnit(PricingUnit pricingUnit) { this.pricingUnit = pricingUnit; }

    public BigDecimal getUnitPrice() { return unitPrice; }
    public void setUnitPrice(BigDecimal unitPrice) { this.unitPrice = unitPrice; }

    public BigDecimal getTotalAmount() { return totalAmount; }
    public void setTotalAmount(BigDecimal totalAmount) { this.totalAmount = totalAmount; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    public String getPickupTimeZone() { return pickupTimeZone; }
    public void setPickupTimeZone(String value) { pickupTimeZone = value; }
}
