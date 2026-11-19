package com.ridersync.rides.domain;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "waypoints", schema = "rides_schema")
public class Waypoint {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "ride_id", nullable = false)
    @JsonIgnore
    private Ride ride;

    @Column(name = "sequence_order", nullable = false)
    private Integer sequenceOrder;

    @Column(name = "location_name")
    private String locationName;

    @Column(nullable = false)
    private Double latitude;

    @Column(nullable = false)
    private Double longitude;

    @Column(name = "is_stopover")
    private Boolean isStopover = false;

    @Embedded
    private StopPlan stopPlan;

    public StopPlan getStopPlan() { return stopPlan; }
    public void setStopPlan(StopPlan stopPlan) { this.stopPlan = stopPlan; }

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    public Waypoint() {}

    public Waypoint(UUID id, Ride ride, Integer sequenceOrder, String locationName, Double latitude, Double longitude, Boolean isStopover, ZonedDateTime createdAt) {
        this.id = id;
        this.ride = ride;
        this.sequenceOrder = sequenceOrder;
        this.locationName = locationName;
        this.latitude = latitude;
        this.longitude = longitude;
        this.isStopover = isStopover != null ? isStopover : false;
        this.createdAt = createdAt;
    }

    public static WaypointBuilder builder() { return new WaypointBuilder(); }

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public Ride getRide() { return ride; }
    public void setRide(Ride ride) { this.ride = ride; }

    public Integer getSequenceOrder() { return sequenceOrder; }
    public void setSequenceOrder(Integer sequenceOrder) { this.sequenceOrder = sequenceOrder; }

    public String getLocationName() { return locationName; }
    public void setLocationName(String locationName) { this.locationName = locationName; }

    public Double getLatitude() { return latitude; }
    public void setLatitude(Double latitude) { this.latitude = latitude; }

    public Double getLongitude() { return longitude; }
    public void setLongitude(Double longitude) { this.longitude = longitude; }

    public Boolean getIsStopover() { return isStopover; }
    public void setIsStopover(Boolean stopover) { isStopover = stopover; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    public static class WaypointBuilder {
        private UUID id;
        private Ride ride;
        private Integer sequenceOrder;
        private String locationName;
        private Double latitude;
        private Double longitude;
        private Boolean isStopover = false;
        private ZonedDateTime createdAt;

        public WaypointBuilder id(UUID id) { this.id = id; return this; }
        public WaypointBuilder ride(Ride ride) { this.ride = ride; return this; }
        public WaypointBuilder sequenceOrder(Integer sequenceOrder) { this.sequenceOrder = sequenceOrder; return this; }
        public WaypointBuilder locationName(String locationName) { this.locationName = locationName; return this; }
        public WaypointBuilder latitude(Double latitude) { this.latitude = latitude; return this; }
        public WaypointBuilder longitude(Double longitude) { this.longitude = longitude; return this; }
        public WaypointBuilder isStopover(Boolean isStopover) { this.isStopover = isStopover; return this; }
        public WaypointBuilder createdAt(ZonedDateTime createdAt) { this.createdAt = createdAt; return this; }

        public Waypoint build() {
            return new Waypoint(id, ride, sequenceOrder, locationName, latitude, longitude, isStopover, createdAt);
        }
    }
}
