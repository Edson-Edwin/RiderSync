package com.ridersync.rental.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;
import org.locationtech.jts.geom.Point;

import java.math.BigDecimal;
import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "rental_listings", schema = "rental_schema")
public class RentalListing {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @Column(name = "motorcycle_id", nullable = false)
    private UUID motorcycleId;

    @Column(name = "owner_user_id", nullable = false)
    private UUID ownerUserId;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "agency_id", nullable = false)
    private Agency agency;

    @Enumerated(EnumType.STRING)
    @Column(name = "listing_type", nullable = false)
    private ListingType listingType;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private ListingStatus status = ListingStatus.INACTIVE;

    @Column(columnDefinition = "geography(Point, 4326)")
    private Point location;

    @Column(name = "hourly_price")
    private BigDecimal hourlyPrice;

    @Column(name = "daily_price")
    private BigDecimal dailyPrice;

    @Column(name = "monthly_price")
    private BigDecimal monthlyPrice;

    @Column(name = "make", length = 100)
    private String make;

    @Column(name = "model", length = 100)
    private String model;

    @Column(name = "year")
    private Integer year;

    @Column(name = "displacement_cc")
    private Integer displacementCc;

    @Column(name = "bike_title")
    private String bikeTitle;

    @Column(name = "primary_image_url", length = 2048)
    private String primaryImageUrl;

    @Column(columnDefinition = "TEXT")
    private String description;

    @Column(name = "pickup_address", length = 1000)
    private String pickupAddress;

    @Column(name = "pickup_contact", length = 1000)
    private String pickupContact;

    @Column(name = "pickup_instructions", length = 2000)
    private String pickupInstructions;

    @Column(name = "rental_terms", length = 4000)
    private String rentalTerms;

    @Column(name = "has_rental_permission", nullable = false)
    private boolean hasRentalPermission = false;

    @Column(name = "document_review_required", nullable = false)
    private boolean documentReviewRequired;

    public boolean isDocumentReviewRequired() { return documentReviewRequired; }
    public void setDocumentReviewRequired(boolean required) { this.documentReviewRequired = required; }

    // V5 allows SQL NULL on historical rows. Retain it until the owner changes
    // that declaration; the public boolean denotes an affirmative declaration.
    @Column(name = "has_rc")
    private Boolean hasRc = false;

    @Column(name = "has_permit")
    private Boolean hasPermit = false;

    @Column(name = "has_insurance")
    private Boolean hasInsurance = false;

    @Column(name = "has_puc")
    private Boolean hasPuc = false;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at")
    private ZonedDateTime updatedAt;

    public RentalListing() {}

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public UUID getMotorcycleId() { return motorcycleId; }
    public void setMotorcycleId(UUID motorcycleId) { this.motorcycleId = motorcycleId; }

    public UUID getOwnerUserId() { return ownerUserId; }
    public void setOwnerUserId(UUID ownerUserId) { this.ownerUserId = ownerUserId; }

    public Agency getAgency() { return agency; }
    public void setAgency(Agency agency) { this.agency = agency; }

    public ListingType getListingType() { return listingType; }
    public void setListingType(ListingType listingType) { this.listingType = listingType; }

    public ListingStatus getStatus() { return status; }
    public void setStatus(ListingStatus status) { this.status = status; }

    public Point getLocation() { return location; }
    public void setLocation(Point location) { this.location = location; }

    public BigDecimal getHourlyPrice() { return hourlyPrice; }
    public void setHourlyPrice(BigDecimal hourlyPrice) { this.hourlyPrice = hourlyPrice; }

    public BigDecimal getDailyPrice() { return dailyPrice; }
    public void setDailyPrice(BigDecimal dailyPrice) { this.dailyPrice = dailyPrice; }

    public BigDecimal getMonthlyPrice() { return monthlyPrice; }
    public void setMonthlyPrice(BigDecimal monthlyPrice) { this.monthlyPrice = monthlyPrice; }

    public String getMake() { return make; }
    public void setMake(String make) { this.make = make; }

    public String getModel() { return model; }
    public void setModel(String model) { this.model = model; }

    public Integer getYear() { return year; }
    public void setYear(Integer year) { this.year = year; }

    public Integer getDisplacementCc() { return displacementCc; }
    public void setDisplacementCc(Integer displacementCc) { this.displacementCc = displacementCc; }

    public String getBikeTitle() { return bikeTitle; }
    public void setBikeTitle(String bikeTitle) { this.bikeTitle = bikeTitle; }

    public String getPrimaryImageUrl() { return primaryImageUrl; }
    public void setPrimaryImageUrl(String primaryImageUrl) { this.primaryImageUrl = primaryImageUrl; }

    public String getPickupAddress() { return pickupAddress; }
    public void setPickupAddress(String value) { this.pickupAddress = value; }

    public String getPickupContact() { return pickupContact; }
    public void setPickupContact(String value) { this.pickupContact = value; }

    public String getPickupInstructions() { return pickupInstructions; }
    public void setPickupInstructions(String value) { this.pickupInstructions = value; }

    public String getRentalTerms() { return rentalTerms; }
    public void setRentalTerms(String value) { this.rentalTerms = value; }

    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    public boolean isHasRentalPermission() { return hasRentalPermission; }
    public void setHasRentalPermission(boolean hasRentalPermission) { this.hasRentalPermission = hasRentalPermission; }

    public ZonedDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; }

    public boolean isHasRc() { return Boolean.TRUE.equals(hasRc); }
    public void setHasRc(boolean hasRc) { this.hasRc = hasRc; }

    public boolean isHasPermit() { return Boolean.TRUE.equals(hasPermit); }
    public void setHasPermit(boolean hasPermit) { this.hasPermit = hasPermit; }

    public boolean isHasInsurance() { return Boolean.TRUE.equals(hasInsurance); }
    public void setHasInsurance(boolean hasInsurance) { this.hasInsurance = hasInsurance; }

    public boolean isHasPuc() { return Boolean.TRUE.equals(hasPuc); }
    public void setHasPuc(boolean hasPuc) { this.hasPuc = hasPuc; }

    @Column(name = "included_mileage", length = 500)
    private String includedMileage;

    @Column(name = "fuel_policy", length = 500)
    private String fuelPolicy;

    @Column(name = "pickup_hours", length = 500)
    private String pickupHours;

    public String getIncludedMileage() { return includedMileage; }
    public void setIncludedMileage(String value) { this.includedMileage = value; }
    public String getFuelPolicy() { return fuelPolicy; }
    public void setFuelPolicy(String value) { this.fuelPolicy = value; }
    public String getPickupHours() { return pickupHours; }
    public void setPickupHours(String value) { this.pickupHours = value; }
}
