package com.ridersync.rental.dto;

import com.ridersync.rental.domain.ListingType;
import com.ridersync.rental.domain.ListingStatus;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public class RentalListingDto {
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
    private List<RentalListingPhotoDto> photos = new ArrayList<>();
    private Double distanceMeters; // populated by nearby query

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
    public void setStatus(ListingStatus status) { this.status = status; }

    public Double getLatitude() { return latitude; }
    public void setLatitude(Double latitude) { this.latitude = latitude; }

    public Double getLongitude() { return longitude; }
    public void setLongitude(Double longitude) { this.longitude = longitude; }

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

    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }

    public List<RentalListingPhotoDto> getPhotos() { return photos; }
    public void setPhotos(List<RentalListingPhotoDto> photos) { this.photos = photos; }

    public Double getDistanceMeters() { return distanceMeters; }
    public void setDistanceMeters(Double distanceMeters) { this.distanceMeters = distanceMeters; }

    public boolean isHasRentalPermission() { return hasRentalPermission; }
    public void setHasRentalPermission(boolean hasRentalPermission) { this.hasRentalPermission = hasRentalPermission; }

    public boolean isHasRc() { return hasRc; }
    public void setHasRc(boolean hasRc) { this.hasRc = hasRc; }

    public boolean isHasPermit() { return hasPermit; }
    public void setHasPermit(boolean hasPermit) { this.hasPermit = hasPermit; }

    public boolean isHasInsurance() { return hasInsurance; }
    public void setHasInsurance(boolean hasInsurance) { this.hasInsurance = hasInsurance; }

    public boolean isHasPuc() { return hasPuc; }
    public void setHasPuc(boolean hasPuc) { this.hasPuc = hasPuc; }
}
