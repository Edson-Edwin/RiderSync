package com.ridersync.auth.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "motorcycles", schema = "auth_schema")
public class Motorcycle {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(nullable = false)
    private String make;

    @Column(nullable = false)
    private String model;

    @Column(nullable = false)
    private Integer year;

    @Column(name = "license_plate")
    private String licensePlate;

    private String color;

    @Column(name = "displacement_cc")
    private Integer displacementCc;

    @Column(name = "is_primary", nullable = false)
    private Boolean isPrimary = false;

    @Column(name = "owner_name")
    private String ownerName;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at")
    private ZonedDateTime updatedAt;

    public Motorcycle() {}

    public Motorcycle(UUID id, UUID userId, String make, String model, Integer year, String licensePlate, String color, Integer displacementCc, Boolean isPrimary, String ownerName, ZonedDateTime createdAt, ZonedDateTime updatedAt) {
        this.id = id;
        this.userId = userId;
        this.make = make;
        this.model = model;
        this.year = year;
        this.licensePlate = licensePlate;
        this.color = color;
        this.displacementCc = displacementCc;
        this.isPrimary = isPrimary != null ? isPrimary : false;
        this.ownerName = ownerName;
        this.createdAt = createdAt;
        this.updatedAt = updatedAt;
    }

    public static MotorcycleBuilder builder() {
        return new MotorcycleBuilder();
    }

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }

    public String getMake() { return make; }
    public void setMake(String make) { this.make = make; }

    public String getModel() { return model; }
    public void setModel(String model) { this.model = model; }

    public Integer getYear() { return year; }
    public void setYear(Integer year) { this.year = year; }

    public String getLicensePlate() { return licensePlate; }
    public void setLicensePlate(String licensePlate) { this.licensePlate = licensePlate; }

    public String getColor() { return color; }
    public void setColor(String color) { this.color = color; }

    public Integer getDisplacementCc() { return displacementCc; }
    public void setDisplacementCc(Integer displacementCc) { this.displacementCc = displacementCc; }

    public Boolean getIsPrimary() { return isPrimary; }
    public void setIsPrimary(Boolean primary) { isPrimary = primary; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    public String getOwnerName() { return ownerName; }
    public void setOwnerName(String ownerName) { this.ownerName = ownerName; }

    public ZonedDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; }

    public static class MotorcycleBuilder {
        private UUID id;
        private UUID userId;
        private String make;
        private String model;
        private Integer year;
        private String licensePlate;
        private String color;
        private Integer displacementCc;
        private Boolean isPrimary = false;
        private ZonedDateTime createdAt;
        private ZonedDateTime updatedAt;
        private String ownerName;

        public MotorcycleBuilder id(UUID id) { this.id = id; return this; }
        public MotorcycleBuilder userId(UUID userId) { this.userId = userId; return this; }
        public MotorcycleBuilder make(String make) { this.make = make; return this; }
        public MotorcycleBuilder model(String model) { this.model = model; return this; }
        public MotorcycleBuilder year(Integer year) { this.year = year; return this; }
        public MotorcycleBuilder licensePlate(String licensePlate) { this.licensePlate = licensePlate; return this; }
        public MotorcycleBuilder color(String color) { this.color = color; return this; }
        public MotorcycleBuilder displacementCc(Integer displacementCc) { this.displacementCc = displacementCc; return this; }
        public MotorcycleBuilder isPrimary(Boolean isPrimary) { this.isPrimary = isPrimary; return this; }
        public MotorcycleBuilder createdAt(ZonedDateTime createdAt) { this.createdAt = createdAt; return this; }
        public MotorcycleBuilder updatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; return this; }
        public MotorcycleBuilder ownerName(String ownerName) { this.ownerName = ownerName; return this; }

        public Motorcycle build() {
            return new Motorcycle(id, userId, make, model, year, licensePlate, color, displacementCc, isPrimary, ownerName, createdAt, updatedAt);
        }
    }
}
