package com.ridersync.rental.dto;

import jakarta.validation.constraints.NotBlank;

public class RentalOwnerOnboardRequest {
    @NotBlank(message = "Business or display name is required")
    private String businessName;

    private String phone;
    private String email;
    private String bio;

    public RentalOwnerOnboardRequest() {}

    public String getBusinessName() { return businessName; }
    public void setBusinessName(String businessName) { this.businessName = businessName; }

    public String getPhone() { return phone; }
    public void setPhone(String phone) { this.phone = phone; }

    public String getEmail() { return email; }
    public void setEmail(String email) { this.email = email; }

    public String getBio() { return bio; }
    public void setBio(String bio) { this.bio = bio; }
}
