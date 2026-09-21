package com.ridersync.rental.dto;

import com.ridersync.rental.domain.BookingStatus;
import com.ridersync.rental.domain.PaymentStatus;
import com.ridersync.rental.domain.PricingUnit;
import java.math.BigDecimal;
import java.time.ZonedDateTime;
import java.util.UUID;

public class BookingResponse {
    private UUID id;
    private UUID listingId;
    private UUID renterUserId;
    private ZonedDateTime startTime;
    private ZonedDateTime endTime;
    private BookingStatus status;
    private PaymentStatus paymentStatus;
    private PricingUnit pricingUnit;
    private BigDecimal unitPrice;
    private BigDecimal totalAmount;

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }
    public UUID getListingId() { return listingId; }
    public void setListingId(UUID listingId) { this.listingId = listingId; }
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
}
