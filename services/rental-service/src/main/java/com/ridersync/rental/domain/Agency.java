package com.ridersync.rental.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;
import org.locationtech.jts.geom.Point;

import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "agencies", schema = "rental_schema")
public class Agency {
    @Column(name="deleted_at")
    private ZonedDateTime deletedAt;
    public ZonedDateTime getDeletedAt() { return deletedAt; }

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;
    @Column(name="verification_status",nullable=false)
    private String verificationStatus = "PENDING";
    public String getVerificationStatus() { return verificationStatus; }
    public void setVerificationStatus(String value) { verificationStatus=value; }

    @Column(name = "owner_user_id", nullable = false)
    private UUID ownerUserId;

    @Column(nullable = false)
    private String name;

    @Column(name = "contact_info")
    private String contactInfo;

    @Column(columnDefinition = "geography(Point, 4326)")
    private Point location;

    @Column(name = "license_number")
    private String licenseNumber;

    @Column(name = "license_validity")
    private LocalDate licenseValidity;

    @Column(name = "licensing_authority")
    private String licensingAuthority;

    @Column(name = "address")
    private String address;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at")
    private ZonedDateTime updatedAt;

    public Agency() {}

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public UUID getOwnerUserId() { return ownerUserId; }
    public void setOwnerUserId(UUID ownerUserId) { this.ownerUserId = ownerUserId; }

    public String getName() { return name; }
    public void setName(String name) { this.name = name; }

    public String getContactInfo() { return contactInfo; }
    public void setContactInfo(String contactInfo) { this.contactInfo = contactInfo; }

    public Point getLocation() { return location; }
    public void setLocation(Point location) { this.location = location; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    public ZonedDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; }

    public String getLicenseNumber() { return licenseNumber; }
    public void setLicenseNumber(String licenseNumber) { this.licenseNumber = licenseNumber; }

    public LocalDate getLicenseValidity() { return licenseValidity; }
    public void setLicenseValidity(LocalDate licenseValidity) { this.licenseValidity = licenseValidity; }

    public String getLicensingAuthority() { return licensingAuthority; }
    public void setLicensingAuthority(String licensingAuthority) { this.licensingAuthority = licensingAuthority; }

    public String getAddress() { return address; }
    public void setAddress(String address) { this.address = address; }
}
