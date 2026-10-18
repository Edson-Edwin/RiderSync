package com.ridersync.rides.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "ride_location_snapshots", schema = "rides_schema", uniqueConstraints = {
        @UniqueConstraint(columnNames = {"ride_id", "user_id"})
})
public class RideLocationSnapshot {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @Column(name = "ride_id", nullable = false)
    private UUID rideId;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(nullable = false)
    private Double latitude;

    @Column(nullable = false)
    private Double longitude;

    @Column(name = "speed_kmh")
    private Double speedKmh = 0.0;

    @Column(name = "heading")
    private Double heading = 0.0;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at")
    private ZonedDateTime updatedAt;

    @com.fasterxml.jackson.annotation.JsonIgnore
    @Column(name = "observed_at", nullable = false, insertable = false, updatable = false)
    private ZonedDateTime observedAt;

    public RideLocationSnapshot() {}

    public RideLocationSnapshot(UUID id, UUID rideId, UUID userId, Double latitude, Double longitude, Double speedKmh, Double heading, ZonedDateTime createdAt, ZonedDateTime updatedAt) {
        this.id = id;
        this.rideId = rideId;
        this.userId = userId;
        this.latitude = latitude;
        this.longitude = longitude;
        this.speedKmh = speedKmh != null ? speedKmh : 0.0;
        this.heading = heading != null ? heading : 0.0;
        this.createdAt = createdAt;
        this.updatedAt = updatedAt;
    }

    public static RideLocationSnapshotBuilder builder() { return new RideLocationSnapshotBuilder(); }

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public UUID getRideId() { return rideId; }
    public void setRideId(UUID rideId) { this.rideId = rideId; }

    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }

    public Double getLatitude() { return latitude; }
    public void setLatitude(Double latitude) { this.latitude = latitude; }

    public Double getLongitude() { return longitude; }
    public void setLongitude(Double longitude) { this.longitude = longitude; }

    public Double getSpeedKmh() { return speedKmh; }
    public void setSpeedKmh(Double speedKmh) { this.speedKmh = speedKmh; }

    public Double getHeading() { return heading; }
    public void setHeading(Double heading) { this.heading = heading; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    public ZonedDateTime getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; }

    public static class RideLocationSnapshotBuilder {
        private UUID id;
        private UUID rideId;
        private UUID userId;
        private Double latitude;
        private Double longitude;
        private Double speedKmh = 0.0;
        private Double heading = 0.0;
        private ZonedDateTime createdAt;
        private ZonedDateTime updatedAt;

        public RideLocationSnapshotBuilder id(UUID id) { this.id = id; return this; }
        public RideLocationSnapshotBuilder rideId(UUID rideId) { this.rideId = rideId; return this; }
        public RideLocationSnapshotBuilder userId(UUID userId) { this.userId = userId; return this; }
        public RideLocationSnapshotBuilder latitude(Double latitude) { this.latitude = latitude; return this; }
        public RideLocationSnapshotBuilder longitude(Double longitude) { this.longitude = longitude; return this; }
        public RideLocationSnapshotBuilder speedKmh(Double speedKmh) { this.speedKmh = speedKmh; return this; }
        public RideLocationSnapshotBuilder heading(Double heading) { this.heading = heading; return this; }
        public RideLocationSnapshotBuilder createdAt(ZonedDateTime createdAt) { this.createdAt = createdAt; return this; }
        public RideLocationSnapshotBuilder updatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; return this; }

        public RideLocationSnapshot build() {
            return new RideLocationSnapshot(id, rideId, userId, latitude, longitude, speedKmh, heading, createdAt, updatedAt);
        }
    }
}
