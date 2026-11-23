package com.ridersync.rental.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.ridersync.rental.domain.ListingType;
import com.ridersync.rental.domain.ListingStatus;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public class RentalListingDto {
    public static final List<String> DOCUMENT_FIELDS = List.of("hasRc", "hasPermit", "hasInsurance", "hasPuc");

    // PATCH distinguishes an omitted property from a request to clear it.
    private final java.util.Set<String> supplied = new java.util.HashSet<>();
    public boolean supplied(String field) { return supplied.contains(field); }
    public boolean reviewsOnlyDocuments() { return documentsReviewed && DOCUMENT_FIELDS.containsAll(supplied); }

    private UUID id;
    private UUID motorcycleId;
    private UUID ownerUserId;
    private UUID agencyId;
    private String agencyName;
    private ListingType listingType;
    private ListingStatus status;
    private Double latitude;
    private Double longitude;
    private BigDecimal hourlyPrice;
    private BigDecimal dailyPrice;
    private BigDecimal monthlyPrice;
    @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
    private boolean documentsReviewed;
    private Boolean documentReviewRequired;
    private boolean hasRentalPermission;
    private boolean hasRc;
    private boolean hasPermit;
    private boolean hasInsurance;
    private boolean hasPuc;

    // Snapshot fields
    private String make;
    private String model;
    private Integer year;
    private Integer displacementCc;
    private String bikeTitle;
    private String primaryImageUrl;
    private String description;

    private String pickupAddress;

    private String pickupContact;

    private String pickupInstructions;

    private String rentalTerms;
    private List<RentalListingPhotoDto> photos = new ArrayList<>();
    private TripQuote tripQuote;
    @JsonProperty(access = JsonProperty.Access.READ_ONLY)
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public TripQuote getTripQuote() { return tripQuote; }
    public void setTripQuote(TripQuote tripQuote) { this.tripQuote = tripQuote; }
    private Double distanceMeters; // populated by nearby query

    @JsonProperty(access = JsonProperty.Access.READ_ONLY)
    public String getCurrency() { return "INR"; }
    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public UUID getMotorcycleId() { return motorcycleId; }
    public void setMotorcycleId(UUID motorcycleId) { this.motorcycleId = motorcycleId; }

    public UUID getOwnerUserId() { return ownerUserId; }
    public void setOwnerUserId(UUID ownerUserId) { this.ownerUserId = ownerUserId; }

    public UUID getAgencyId() { return agencyId; }
    public void setAgencyId(UUID agencyId) { this.agencyId = agencyId; }

    public String getAgencyName() { return agencyName; }
    public void setAgencyName(String agencyName) { this.agencyName = agencyName; }

    public ListingType getListingType() { return listingType; }
    public void setListingType(ListingType listingType) { this.listingType = listingType; }

    public ListingStatus getStatus() { return status; }
    public void setStatus(ListingStatus status) { supplied.add("status"); this.status = status; }

    public Double getLatitude() { return latitude; }
    public void setLatitude(Double latitude) { supplied.add("latitude"); this.latitude = latitude; }

    public Double getLongitude() { return longitude; }
    public void setLongitude(Double longitude) { supplied.add("longitude"); this.longitude = longitude; }

    public BigDecimal getHourlyPrice() { return hourlyPrice; }
    public void setHourlyPrice(BigDecimal hourlyPrice) { supplied.add("hourlyPrice"); this.hourlyPrice = hourlyPrice; }

    public BigDecimal getDailyPrice() { return dailyPrice; }
    public void setDailyPrice(BigDecimal dailyPrice) { supplied.add("dailyPrice"); this.dailyPrice = dailyPrice; }

    public BigDecimal getMonthlyPrice() { return monthlyPrice; }
    public void setMonthlyPrice(BigDecimal monthlyPrice) { supplied.add("monthlyPrice"); this.monthlyPrice = monthlyPrice; }

    public String getMake() { return make; }
    public void setMake(String make) { supplied.add("make"); this.make = make; }

    public String getModel() { return model; }
    public void setModel(String model) { supplied.add("model"); this.model = model; }

    public Integer getYear() { return year; }
    public void setYear(Integer year) { supplied.add("year"); this.year = year; }

    public Integer getDisplacementCc() { return displacementCc; }
    public void setDisplacementCc(Integer displacementCc) { supplied.add("displacementCc"); this.displacementCc = displacementCc; }

    public String getBikeTitle() { return bikeTitle; }
    public void setBikeTitle(String bikeTitle) { supplied.add("bikeTitle"); this.bikeTitle = bikeTitle; }

    public String getPrimaryImageUrl() { return primaryImageUrl; }
    public void setPrimaryImageUrl(String primaryImageUrl) { supplied.add("primaryImageUrl"); this.primaryImageUrl = primaryImageUrl; }

    public String getPickupAddress() { return pickupAddress; }
    public void setPickupAddress(String value) { supplied.add("pickupAddress"); this.pickupAddress = value; }

    public String getPickupContact() { return pickupContact; }
    public void setPickupContact(String value) { supplied.add("pickupContact"); this.pickupContact = value; }

    public String getPickupInstructions() { return pickupInstructions; }
    public void setPickupInstructions(String value) { supplied.add("pickupInstructions"); this.pickupInstructions = value; }

    public String getRentalTerms() { return rentalTerms; }
    public void setRentalTerms(String value) { supplied.add("rentalTerms"); this.rentalTerms = value; }

    public String getDescription() { return description; }
    public void setDescription(String description) { supplied.add("description"); this.description = description; }

    public List<RentalListingPhotoDto> getPhotos() { return photos; }
    public void setPhotos(List<RentalListingPhotoDto> photos) { this.photos = photos; }

    public Double getDistanceMeters() { return distanceMeters; }
    public void setDistanceMeters(Double distanceMeters) { this.distanceMeters = distanceMeters; }

    public boolean isDocumentsReviewed() { return documentsReviewed; }
    public void setDocumentsReviewed(boolean reviewed) { this.documentsReviewed = reviewed; }

    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    @com.fasterxml.jackson.annotation.JsonProperty(access = com.fasterxml.jackson.annotation.JsonProperty.Access.READ_ONLY)
    public Boolean getDocumentReviewRequired() { return documentReviewRequired; }
    public void setDocumentReviewRequired(boolean required) { this.documentReviewRequired = required; }

    public boolean isHasRentalPermission() { return hasRentalPermission; }
    public void setHasRentalPermission(boolean hasRentalPermission) { supplied.add("hasRentalPermission"); this.hasRentalPermission = hasRentalPermission; }

    public boolean isHasRc() { return hasRc; }
    public void setHasRc(boolean hasRc) { supplied.add("hasRc"); this.hasRc = hasRc; }

    public boolean isHasPermit() { return hasPermit; }
    public void setHasPermit(boolean hasPermit) { supplied.add("hasPermit"); this.hasPermit = hasPermit; }

    public boolean isHasInsurance() { return hasInsurance; }
    public void setHasInsurance(boolean hasInsurance) { supplied.add("hasInsurance"); this.hasInsurance = hasInsurance; }

    public boolean isHasPuc() { return hasPuc; }
    public void setHasPuc(boolean hasPuc) { supplied.add("hasPuc"); this.hasPuc = hasPuc; }

    private String includedMileage;

    private String fuelPolicy;

    private String pickupHours;

    public String getIncludedMileage() { return includedMileage; }
    public void setIncludedMileage(String value) { supplied.add("includedMileage"); this.includedMileage = value; }
    public String getFuelPolicy() { return fuelPolicy; }
    public void setFuelPolicy(String value) { supplied.add("fuelPolicy"); this.fuelPolicy = value; }
    public String getPickupHours() { return pickupHours; }
    public void setPickupHours(String value) { supplied.add("pickupHours"); this.pickupHours = value; }
    public String getTermsKey() { return com.ridersync.rental.service.TripTerms.key(rentalTerms,includedMileage,fuelPolicy,pickupHours); }

    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    @com.fasterxml.jackson.annotation.JsonProperty(access = com.fasterxml.jackson.annotation.JsonProperty.Access.READ_ONLY)
    private com.ridersync.rental.service.PickupScheduleService.Schedule pickupSchedule;

    public com.ridersync.rental.service.PickupScheduleService.Schedule getPickupSchedule() { return pickupSchedule; }
    public void setPickupSchedule(com.ridersync.rental.service.PickupScheduleService.Schedule value) { pickupSchedule = value; }
}
