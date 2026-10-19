package com.ridersync.rental.dto;

import java.time.LocalDate;
import java.util.UUID;

public class AgencyDto {
    private String verificationStatus;
    public String getVerificationStatus() { return verificationStatus; }
    public void setVerificationStatus(String value) { verificationStatus=value; }
    private UUID id;
    private UUID ownerUserId;
    private String name;
    private String contactInfo;
    private Double latitude;
    private Double longitude;
    private String licenseNumber;
    private LocalDate licenseValidity;
    @com.fasterxml.jackson.annotation.JsonIgnore
    private boolean licenseValiditySupplied;
    private String licensingAuthority;
    private String address;

    // Getters and Setters
    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }
    public UUID getOwnerUserId() { return ownerUserId; }
    public void setOwnerUserId(UUID ownerUserId) { this.ownerUserId = ownerUserId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getContactInfo() { return contactInfo; }
    public void setContactInfo(String contactInfo) { this.contactInfo = contactInfo; }
    public Double getLatitude() { return latitude; }
    public void setLatitude(Double latitude) { this.latitude = latitude; }
    public Double getLongitude() { return longitude; }
    public void setLongitude(Double longitude) { this.longitude = longitude; }
    public String getLicenseNumber() { return licenseNumber; }
    public void setLicenseNumber(String licenseNumber) { this.licenseNumber = licenseNumber; }
    public LocalDate getLicenseValidity() { return licenseValidity; }
    public void setLicenseValidity(LocalDate licenseValidity) { this.licenseValidity = licenseValidity; this.licenseValiditySupplied = true; }
    @com.fasterxml.jackson.annotation.JsonIgnore
    public boolean isLicenseValiditySupplied() { return licenseValiditySupplied; }
    public String getLicensingAuthority() { return licensingAuthority; }
    public void setLicensingAuthority(String licensingAuthority) { this.licensingAuthority = licensingAuthority; }
    public String getAddress() { return address; }
    public void setAddress(String address) { this.address = address; }
}
