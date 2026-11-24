package com.ridersync.rental.domain;

import io.hypersistence.utils.hibernate.type.range.PostgreSQLRangeType;
import io.hypersistence.utils.hibernate.type.range.Range;
import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.Type;
import org.hibernate.annotations.Generated;
import org.hibernate.generator.EventType;
import org.hibernate.annotations.UpdateTimestamp;

import java.math.BigDecimal;
import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "bookings", schema = "rental_schema", uniqueConstraints =
        @UniqueConstraint(name = "uq_bookings_renter_key", columnNames = {"renter_user_id", "idempotency_key"}))
public class Booking {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "listing_id", nullable = false)
    private RentalListing listing;

    @Column(name = "renter_user_id", nullable = false)
    private UUID renterUserId;

    @Type(PostgreSQLRangeType.class)
    @Column(name = "rental_period", columnDefinition = "tsrange", nullable = false)
    private Range<ZonedDateTime> rentalPeriod;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private BookingStatus status;

    @Enumerated(EnumType.STRING)
    @Column(name = "payment_status", nullable = false)
    private PaymentStatus paymentStatus;

    @Enumerated(EnumType.STRING)
    @Column(name = "pricing_unit", nullable = false)
    private PricingUnit pricingUnit;

    @Column(name = "unit_price", nullable = false)
    private BigDecimal unitPrice;

    @Column(name = "currency", length = 3, updatable = false)
    private String currency;

    public String getCurrency() { return currency; }
    public void setCurrency(String currency) { this.currency = currency; }

    @Column(name = "total_amount", nullable = false)
    private BigDecimal totalAmount;

    @Column(name = "idempotency_key")
    private String idempotencyKey;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at")
    private ZonedDateTime updatedAt;

    @Generated(event = EventType.INSERT)
    @Column(name = "bike_title", insertable = false, updatable = false)
    private String bikeTitle;

    @Generated(event = EventType.INSERT)
    @Column(name = "agency_name", insertable = false, updatable = false)
    private String agencyName;

    @Generated(event = EventType.INSERT)
    @Column(name = "pickup_address", insertable = false, updatable = false)
    private String pickupAddress;

    @Generated(event = EventType.INSERT)
    @Column(name = "pickup_instructions", insertable = false, updatable = false)
    private String pickupInstructions;

    @Generated(event = EventType.INSERT)
    @Column(name = "pickup_contact", insertable = false, updatable = false)
    private String pickupContact;

    @Generated(event = EventType.INSERT)
    @Column(name = "rental_terms", insertable = false, updatable = false)
    private String rentalTerms;

    @Generated(event = EventType.INSERT)
    @Column(name = "historical_details_available", insertable = false, updatable = false)
    private boolean historicalDetailsAvailable;

    @Column(name = "renter_name", length = 120, updatable = false)
    private String renterName;

    public String getBikeTitle() { return bikeTitle; }
    public String getAgencyName() { return agencyName; }
    public String getPickupAddress() { return pickupAddress; }
    public String getPickupInstructions() { return pickupInstructions; }
    public String getPickupContact() { return pickupContact; }
    public String getRentalTerms() { return rentalTerms; }
    public boolean isHistoricalDetailsAvailable() { return historicalDetailsAvailable; }
    public String getRenterName() { return renterName; }
    public void setRenterName(String renterName) { this.renterName = renterName; }

    public Booking() {}

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public RentalListing getListing() { return listing; }
    public void setListing(RentalListing listing) { this.listing = listing; }

    public UUID getRenterUserId() { return renterUserId; }
    public void setRenterUserId(UUID renterUserId) { this.renterUserId = renterUserId; }

    public Range<ZonedDateTime> getRentalPeriod() { return rentalPeriod; }
    public void setRentalPeriod(Range<ZonedDateTime> rentalPeriod) { this.rentalPeriod = rentalPeriod; }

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

    public String getIdempotencyKey() { return idempotencyKey; }
    public void setIdempotencyKey(String idempotencyKey) { this.idempotencyKey = idempotencyKey; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    public ZonedDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; }

    @Generated(event = EventType.INSERT)
    @Column(name = "included_mileage", insertable = false, updatable = false)
    private String includedMileage;

    @Generated(event = EventType.INSERT)
    @Column(name = "fuel_policy", insertable = false, updatable = false)
    private String fuelPolicy;

    @Generated(event = EventType.INSERT)
    @Column(name = "pickup_hours", insertable = false, updatable = false)
    private String pickupHours;

    public String getIncludedMileage() { return includedMileage; }
    public String getFuelPolicy() { return fuelPolicy; }
    public String getPickupHours() { return pickupHours; }

    @Generated(event = EventType.INSERT)
    @Column(name = "pickup_time_zone", insertable = false, updatable = false)
    private String pickupTimeZone;

    @Generated(event = EventType.INSERT)
    @Column(name = "pickup_offset_seconds", insertable = false, updatable = false)
    private Integer pickupOffsetSeconds;

    @Generated(event = EventType.INSERT)
    @Column(name = "return_offset_seconds", insertable = false, updatable = false)
    private Integer returnOffsetSeconds;

    public String getPickupTimeZone() { return pickupTimeZone; }
    public ZonedDateTime pickupAtVenue() { return atOffset(rentalPeriod.lower(), pickupOffsetSeconds); }
    public ZonedDateTime returnAtVenue() { return atOffset(rentalPeriod.upper(), returnOffsetSeconds); }

    private static ZonedDateTime atOffset(ZonedDateTime instant, Integer offsetSeconds) {
        return instant == null || offsetSeconds == null ? instant
                : instant.withZoneSameInstant(java.time.ZoneOffset.ofTotalSeconds(offsetSeconds));
    }
}
