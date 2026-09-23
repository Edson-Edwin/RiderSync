package com.ridersync.rental.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.time.ZonedDateTime;
import java.util.UUID;

public class RentalOwnerDto {
    private UUID userId;
    private String businessName;
    private String phone;
    private String email;
    private String bio;
    private String status;
    private Boolean isVerified;
    private ZonedDateTime createdAt;

    @JsonProperty("isOwner")
    private boolean isOwner;

    public RentalOwnerDto() {}

    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }

    public String getBusinessName() { return businessName; }
    public void setBusinessName(String businessName) { this.businessName = businessName; }

    public String getPhone() { return phone; }
    public void setPhone(String phone) { this.phone = phone; }

    public String getEmail() { return email; }
    public void setEmail(String email) { this.email = email; }

    public String getBio() { return bio; }
    public void setBio(String bio) { this.bio = bio; }

    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }

    public Boolean getIsVerified() { return isVerified; }
    public void setIsVerified(Boolean isVerified) { this.isVerified = isVerified; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    @JsonProperty("isOwner")
    public boolean isOwner() { return isOwner; }

    @JsonProperty("isOwner")
    public void setOwner(boolean owner) { isOwner = owner; }

    @JsonProperty("owner")
    public boolean getOwner() { return isOwner; }
}
