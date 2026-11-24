package com.ridersync.rental.dto;

import com.ridersync.rental.domain.BookingStatus;
import com.ridersync.rental.domain.PaymentStatus;
import com.ridersync.rental.domain.PricingUnit;
import java.math.BigDecimal;
import java.time.ZonedDateTime;
import java.util.UUID;
import java.util.List;
import java.time.Instant;
import com.fasterxml.jackson.annotation.JsonInclude;

public class BookingResponse {
    private UUID id;
    private UUID listingId;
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

    private String bikeTitle;
    private String agencyName;
    private String pickupAddress;
    private String pickupInstructions;
    private String pickupContact;
    private String rentalTerms;
    private boolean historicalDetailsAvailable;
    private String renterName;

    public record StatusChange(BookingStatus status, Instant changedAt) {}
    private List<StatusChange> statusHistory;

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public List<StatusChange> getStatusHistory() { return statusHistory; }
    public void setStatusHistory(List<StatusChange> history) { this.statusHistory = history; }
    public boolean isCanCancel() { return status == BookingStatus.PENDING || status == BookingStatus.CONFIRMED; }

    public String getBikeTitle() { return bikeTitle; }
    public void setBikeTitle(String bikeTitle) { this.bikeTitle = bikeTitle; }
    public String getAgencyName() { return agencyName; }
    public void setAgencyName(String agencyName) { this.agencyName = agencyName; }
    public String getPickupAddress() { return pickupAddress; }
    public void setPickupAddress(String pickupAddress) { this.pickupAddress = pickupAddress; }
    public String getPickupInstructions() { return pickupInstructions; }
    public void setPickupInstructions(String pickupInstructions) { this.pickupInstructions = pickupInstructions; }
    public String getPickupContact() { return pickupContact; }
    public void setPickupContact(String pickupContact) { this.pickupContact = pickupContact; }
    public String getRentalTerms() { return rentalTerms; }
    public void setRentalTerms(String rentalTerms) { this.rentalTerms = rentalTerms; }
    public boolean isHistoricalDetailsAvailable() { return historicalDetailsAvailable; }
    public void setHistoricalDetailsAvailable(boolean historicalDetailsAvailable) { this.historicalDetailsAvailable = historicalDetailsAvailable; }
    public String getRenterName() { return renterName; }
    public void setRenterName(String renterName) { this.renterName = renterName; }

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

    private String includedMileage;

    private String fuelPolicy;

    private String pickupHours;

    public String getIncludedMileage() { return includedMileage; }
    public void setIncludedMileage(String value) { this.includedMileage = value; }
    public String getFuelPolicy() { return fuelPolicy; }
    public void setFuelPolicy(String value) { this.fuelPolicy = value; }
    public String getPickupHours() { return pickupHours; }
    public void setPickupHours(String value) { this.pickupHours = value; }

    public String getPickupTimeZone() { return pickupTimeZone; }
    public void setPickupTimeZone(String value) { pickupTimeZone = value; }
}
