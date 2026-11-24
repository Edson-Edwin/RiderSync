package com.ridersync.rides.domain;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;
import org.springframework.data.domain.Persistable;

import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Entity
@Table(name = "rides", schema = "rides_schema")
public class Ride implements Persistable<UUID> {

    @Id
    private UUID id;

    @Transient
    private boolean newRide = true;

    @Column(name = "creator_id")
    private UUID creatorId;

    @Column(nullable = false)
    private String title;

    private String description;

    private String status = "PUBLISHED";

    private String privacy = "PUBLIC";

    @Column(name = "join_code")
    private String joinCode;

    @Column(name = "total_distance_km")
    private Double totalDistanceKm = 0.0;

    @Column(name = "estimated_duration_min")
    private Double estimatedDurationMin = 0.0;

    @Column(name = "route_provider")
    private String routeProvider;
    public String getRouteProvider() { return routeProvider; }
    public void setRouteProvider(String value) { routeProvider=value; }

    @Column(name = "start_location_name")
    private String startLocationName;

    @Column(name = "end_location_name")
    private String endLocationName;

    @Column(name = "vehicle_profile")
    private String vehicleProfile = "motorcycle";

    @Column(name = "image_url", columnDefinition = "TEXT")
    private String imageUrl;

    @Column(name = "scheduled_at")
    private ZonedDateTime scheduledAt;

    @Column(name = "immediate_departure", nullable = false)
    private boolean immediateDeparture;

    @OneToMany(mappedBy = "ride", cascade = CascadeType.ALL, orphanRemoval = true, fetch = FetchType.LAZY)
    @OrderBy("sequenceOrder ASC")
    private List<Waypoint> waypoints = new ArrayList<>();

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at")
    private ZonedDateTime updatedAt;

    @jakarta.persistence.Embedded
    private RideBriefing briefing = new RideBriefing();
    public RideBriefing getBriefing() { return briefing; }

    public Ride() {}

    public Ride(UUID id, UUID creatorId, String title, String description, String status, String privacy, String joinCode, Double totalDistanceKm, Double estimatedDurationMin, String startLocationName, String endLocationName, String vehicleProfile, String imageUrl, ZonedDateTime scheduledAt, ZonedDateTime createdAt, ZonedDateTime updatedAt) {
        this.id = id;
        this.creatorId = creatorId;
        this.title = title;
        this.description = description;
        this.status = status != null ? status : "PUBLISHED";
        this.privacy = privacy != null ? privacy : "PUBLIC";
        this.joinCode = joinCode;
        this.totalDistanceKm = totalDistanceKm != null ? totalDistanceKm : 0.0;
        this.estimatedDurationMin = estimatedDurationMin != null ? estimatedDurationMin : 0.0;
        this.startLocationName = startLocationName;
        this.endLocationName = endLocationName;
        this.vehicleProfile = vehicleProfile != null ? vehicleProfile : "motorcycle";
        this.imageUrl = imageUrl;
        this.scheduledAt = scheduledAt;
        this.createdAt = createdAt;
        this.updatedAt = updatedAt;
    }

    public static RideBuilder builder() { return new RideBuilder(); }

    @Override
    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    @Override
    @JsonIgnore
    public boolean isNew() { return newRide; }

    @PrePersist
    private void assignIdIfMissing() {
        if (id == null) {
            id = UUID.randomUUID();
        }
    }

    @PostPersist
    @PostLoad
    private void markPersisted() {
        newRide = false;
    }

    public UUID getCreatorId() { return creatorId; }
    public void setCreatorId(UUID creatorId) { this.creatorId = creatorId; }

    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }

    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }

    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }

    public String getPrivacy() { return privacy; }
    public void setPrivacy(String privacy) { this.privacy = privacy; }

    public String getJoinCode() { return joinCode; }
    public void setJoinCode(String joinCode) { this.joinCode = joinCode; }

    public Double getTotalDistanceKm() { return totalDistanceKm; }
    public void setTotalDistanceKm(Double totalDistanceKm) { this.totalDistanceKm = totalDistanceKm; }

    public Double getEstimatedDurationMin() { return estimatedDurationMin; }
    public void setEstimatedDurationMin(Double estimatedDurationMin) { this.estimatedDurationMin = estimatedDurationMin; }

    public String getStartLocationName() { return startLocationName; }
    public void setStartLocationName(String startLocationName) { this.startLocationName = startLocationName; }

    public String getEndLocationName() { return endLocationName; }
    public void setEndLocationName(String endLocationName) { this.endLocationName = endLocationName; }

    public String getVehicleProfile() { return vehicleProfile; }
    public void setVehicleProfile(String vehicleProfile) { this.vehicleProfile = vehicleProfile; }

    public String getImageUrl() { return imageUrl; }
    public void setImageUrl(String imageUrl) { this.imageUrl = imageUrl; }

    public ZonedDateTime getScheduledAt() { return scheduledAt; }
    public void setScheduledAt(ZonedDateTime scheduledAt) { this.scheduledAt = scheduledAt; }

    public void setImmediateDeparture(boolean value) { this.immediateDeparture = value; }

    public String getDepartureMode() {
        if (scheduledAt != null) return "SCHEDULED";
        return immediateDeparture ? "IMMEDIATE" : null;
    }

    public List<Waypoint> getWaypoints() { return waypoints; }
    public void setWaypoints(List<Waypoint> waypoints) { this.waypoints = waypoints; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    public ZonedDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; }

    public static class RideBuilder {
        private UUID id;
        private UUID creatorId;
        private String title;
        private String description;
        private String status = "PUBLISHED";
        private String privacy = "PUBLIC";
        private String joinCode;
        private Double totalDistanceKm = 0.0;
        private Double estimatedDurationMin = 0.0;
        private String startLocationName;
        private String endLocationName;
        private String vehicleProfile = "motorcycle";
        private String imageUrl;
        private ZonedDateTime scheduledAt;
        private ZonedDateTime createdAt;
        private ZonedDateTime updatedAt;

        public RideBuilder id(UUID id) { this.id = id; return this; }
        public RideBuilder creatorId(UUID creatorId) { this.creatorId = creatorId; return this; }
        public RideBuilder title(String title) { this.title = title; return this; }
        public RideBuilder description(String description) { this.description = description; return this; }
        public RideBuilder status(String status) { this.status = status; return this; }
        public RideBuilder privacy(String privacy) { this.privacy = privacy; return this; }
        public RideBuilder joinCode(String joinCode) { this.joinCode = joinCode; return this; }
        public RideBuilder totalDistanceKm(Double totalDistanceKm) { this.totalDistanceKm = totalDistanceKm; return this; }
        public RideBuilder estimatedDurationMin(Double estimatedDurationMin) { this.estimatedDurationMin = estimatedDurationMin; return this; }
        public RideBuilder startLocationName(String startLocationName) { this.startLocationName = startLocationName; return this; }
        public RideBuilder endLocationName(String endLocationName) { this.endLocationName = endLocationName; return this; }
        public RideBuilder vehicleProfile(String vehicleProfile) { this.vehicleProfile = vehicleProfile; return this; }
        public RideBuilder imageUrl(String imageUrl) { this.imageUrl = imageUrl; return this; }
        public RideBuilder scheduledAt(ZonedDateTime scheduledAt) { this.scheduledAt = scheduledAt; return this; }
        public RideBuilder createdAt(ZonedDateTime createdAt) { this.createdAt = createdAt; return this; }
        public RideBuilder updatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; return this; }

        public Ride build() {
            return new Ride(id, creatorId, title, description, status, privacy, joinCode, totalDistanceKm, estimatedDurationMin, startLocationName, endLocationName, vehicleProfile, imageUrl, scheduledAt, createdAt, updatedAt);
        }
    }
}
