package com.ridersync.rides.dto;

import com.ridersync.rides.domain.StopPlan;
import com.ridersync.rides.service.RideFieldException;
import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.Valid;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import java.io.IOException;

import java.time.ZonedDateTime;
import java.util.List;
import java.util.UUID;

public class RideDto {

    public static class WaypointRequest {
        public static final String INVALID_ORDER = "Give every stop a unique, nonnegative integer sequence_order.";

        // Reject fractional positions instead of letting Jackson truncate them to integers.
        public static class OrderDeserializer extends JsonDeserializer<Integer> {
            @Override
            public Integer deserialize(JsonParser parser, DeserializationContext context) throws IOException {
                if (!parser.hasToken(JsonToken.VALUE_NUMBER_INT)) {
                    return context.reportInputMismatch(Integer.class, INVALID_ORDER);
                }
                return parser.getIntValue();
            }
        }

        @JsonDeserialize(using = OrderDeserializer.class)
        private Integer sequenceOrder;
        private String locationName;
        @NotNull
        @jakarta.validation.constraints.DecimalMin("-90")
        @jakarta.validation.constraints.DecimalMax("90")
        private Double latitude;
        @NotNull
        @jakarta.validation.constraints.DecimalMin("-180")
        @jakarta.validation.constraints.DecimalMax("180")
        private Double longitude;
        private Boolean isStopover = false;

        private UUID id;
        private StopPlan stopPlan;
        private boolean stopPlanSupplied;

        public UUID getId() { return id; }
        public void setId(UUID id) { this.id = id; }
        public StopPlan getStopPlan() { return stopPlan; }
        public boolean suppliesStopPlan() { return stopPlanSupplied; }

        @JsonSetter("stop_plan")
        public void readStopPlan(JsonNode raw) {
            stopPlanSupplied = true;
            if (raw == null || raw.isNull()) {
                stopPlan = null;
                return;
            }
            if (!raw.isObject()) throw new RideFieldException("waypoints.stop_plan", "Provide a stop plan as an object.");
            var keys = raw.fieldNames();
            while (keys.hasNext()) {
                if (!List.of("kind", "dwell_minutes", "facilities").contains(keys.next()))
                    throw new RideFieldException("waypoints.stop_plan", "Use kind, dwell_minutes or facilities for a stop plan.");
            }
            JsonNode kind = raw.path("kind"), dwell = raw.path("dwell_minutes"), facilities = raw.path("facilities");
            String category = null, amenities = null;
            Integer minutes = null;
            if (!kind.isMissingNode() && !kind.isNull()) {
                if (!kind.isTextual() || !List.of("FUEL", "MEAL", "REST").contains(kind.textValue()))
                    throw new RideFieldException("waypoints.stop_plan.kind", "Choose a fuel, meal or rest stop.");
                category = kind.textValue();
            }
            if (!dwell.isMissingNode() && !dwell.isNull()) {
                if (!dwell.isIntegralNumber() || !dwell.canConvertToInt() || dwell.intValue() < 0 || dwell.intValue() > 1440)
                    throw new RideFieldException("waypoints.stop_plan.dwell_minutes", "Use a whole number of minutes from 0 to 1440.");
                minutes = dwell.intValue();
            }
            if (!facilities.isMissingNode() && !facilities.isNull()) {
                if (!facilities.isTextual() || facilities.textValue().strip().length() > 200)
                    throw new RideFieldException("waypoints.stop_plan.facilities", "Describe the facilities in at most 200 characters.");
                if (!facilities.textValue().isBlank()) amenities = facilities.textValue().strip();
            }
            stopPlan = category == null && minutes == null && amenities == null ? null : new StopPlan(category, minutes, amenities);
        }

        public WaypointRequest atPosition(int index) {
            var visit = new WaypointRequest(index, locationName, latitude, longitude, isStopover);
            visit.id = id;
            visit.stopPlan = stopPlan;
            visit.stopPlanSupplied = stopPlanSupplied;
            return visit;
        }

        public void inheritStopPlan(StopPlan previous) {
            if (!stopPlanSupplied) stopPlan = previous;
        }

        public WaypointRequest() {}

        public WaypointRequest(Integer sequenceOrder, String locationName, Double latitude, Double longitude, Boolean isStopover) {
            this.sequenceOrder = sequenceOrder;
            this.locationName = locationName;
            this.latitude = latitude;
            this.longitude = longitude;
            this.isStopover = isStopover != null ? isStopover : false;
        }

        public Integer getSequenceOrder() { return sequenceOrder; }
        public void setSequenceOrder(Integer sequenceOrder) { this.sequenceOrder = sequenceOrder; }

        public String getLocationName() { return locationName; }
        public void setLocationName(String locationName) { this.locationName = locationName; }

        public Double getLatitude() { return latitude; }
        public void setLatitude(Double latitude) { this.latitude = latitude; }

        public Double getLongitude() { return longitude; }
        public void setLongitude(Double longitude) { this.longitude = longitude; }

        public Boolean getIsStopover() { return isStopover; }
        public void setIsStopover(Boolean isStopover) { this.isStopover = isStopover; }
    }

    public interface Create {}

    public static class CreateRideRequest {
        private com.fasterxml.jackson.databind.JsonNode briefing;
        public com.fasterxml.jackson.databind.JsonNode getBriefing() { return briefing; }
        public void setBriefing(com.fasterxml.jackson.databind.JsonNode briefing) { this.briefing = briefing; }
        public static final String INVALID_PRIVACY = "Choose PUBLIC or PRIVATE for ride privacy.";
        private ZonedDateTime expectedUpdatedAt;
        public ZonedDateTime getExpectedUpdatedAt() { return expectedUpdatedAt; }
        public void setExpectedUpdatedAt(ZonedDateTime value) { expectedUpdatedAt = value; }
        @NotBlank(groups = Create.class)
        private String title;
        private String description;
        private String privacy;
        private String startLocationName;
        private String endLocationName;
        private String vehicleProfile;
        private String imageUrl;
        private ZonedDateTime scheduledAt;
        private String departureMode;
        private boolean scheduledAtSupplied;
        @NotEmpty
        @jakarta.validation.constraints.Size(min = 2, max = 25)
        @Valid
        private List<WaypointRequest> waypoints;

        public CreateRideRequest() {}

        public CreateRideRequest(String title, String description, String privacy, String startLocationName, String endLocationName, String vehicleProfile, String imageUrl, ZonedDateTime scheduledAt, List<WaypointRequest> waypoints) {
            this.title = title;
            this.description = description;
            if (privacy != null) setPrivacy(privacy);
            this.startLocationName = startLocationName;
            this.endLocationName = endLocationName;
            this.vehicleProfile = vehicleProfile;
            this.imageUrl = imageUrl;
            setScheduledAt(scheduledAt);
            this.waypoints = waypoints;
        }

        public String getTitle() { return title; }
        public void setTitle(String title) { this.title = title; }

        public String getDescription() { return description; }
        public void setDescription(String description) { this.description = description; }

        public String getPrivacy() { return privacy; }
        public void setPrivacy(String privacy) {
            // Jackson calls this setter for explicit null; an absent property leaves privacy unset.
            this.privacy = switch (privacy == null ? "" : privacy.toLowerCase(java.util.Locale.ROOT)) {
                case "private" -> "PRIVATE";
                case "public" -> "PUBLIC";
                default -> throw new IllegalArgumentException(INVALID_PRIVACY);
            };
        }

        public String getStartLocationName() { return startLocationName; }
        public void setStartLocationName(String startLocationName) { this.startLocationName = startLocationName; }

        public String getEndLocationName() { return endLocationName; }
        public void setEndLocationName(String endLocationName) { this.endLocationName = endLocationName; }

        public String getVehicleProfile() { return vehicleProfile; }
        public void setVehicleProfile(String vehicleProfile) { this.vehicleProfile = vehicleProfile; }

        public String getImageUrl() { return imageUrl; }
        public void setImageUrl(String imageUrl) { this.imageUrl = imageUrl; }

        public String getDepartureMode() { return departureMode; }
        public void setDepartureMode(String departureMode) { this.departureMode = departureMode; }

        public ZonedDateTime getScheduledAt() { return scheduledAt; }
        public void setScheduledAt(ZonedDateTime scheduledAt) {
            this.scheduledAt = scheduledAt;
            this.scheduledAtSupplied = true;
        }

        public boolean suppliesDeparture() { return departureMode != null || scheduledAtSupplied; }

        public List<WaypointRequest> getWaypoints() { return waypoints; }
        public void setWaypoints(List<WaypointRequest> waypoints) { this.waypoints = waypoints; }
    }

    public static class WaypointResponse {
        private UUID id;
        private Integer sequenceOrder;
        private String locationName;
        private Double latitude;
        private Double longitude;
        private Boolean isStopover;

        private StopPlan stopPlan;
        public StopPlan getStopPlan() { return stopPlan; }

        public WaypointResponse() {}

        public WaypointResponse(UUID id, Integer sequenceOrder, String locationName, Double latitude, Double longitude, Boolean isStopover) {
            this.id = id;
            this.sequenceOrder = sequenceOrder;
            this.locationName = locationName;
            this.latitude = latitude;
            this.longitude = longitude;
            this.isStopover = isStopover;
        }

        public static WaypointResponseBuilder builder() { return new WaypointResponseBuilder(); }

        public UUID getId() { return id; }
        public void setId(UUID id) { this.id = id; }

        public Integer getSequenceOrder() { return sequenceOrder; }
        public void setSequenceOrder(Integer sequenceOrder) { this.sequenceOrder = sequenceOrder; }

        public String getLocationName() { return locationName; }
        public void setLocationName(String locationName) { this.locationName = locationName; }

        public Double getLatitude() { return latitude; }
        public void setLatitude(Double latitude) { this.latitude = latitude; }

        public Double getLongitude() { return longitude; }
        public void setLongitude(Double longitude) { this.longitude = longitude; }

        public Boolean getIsStopover() { return isStopover; }
        public void setIsStopover(Boolean isStopover) { this.isStopover = isStopover; }

        public static class WaypointResponseBuilder {
            private UUID id;
            private Integer sequenceOrder;
            private String locationName;
            private Double latitude;
            private Double longitude;
            private Boolean isStopover;

            private StopPlan stopPlan;
            public WaypointResponseBuilder stopPlan(StopPlan plan) { this.stopPlan = plan; return this; }

            public WaypointResponseBuilder id(UUID id) { this.id = id; return this; }
            public WaypointResponseBuilder sequenceOrder(Integer sequenceOrder) { this.sequenceOrder = sequenceOrder; return this; }
            public WaypointResponseBuilder locationName(String locationName) { this.locationName = locationName; return this; }
            public WaypointResponseBuilder latitude(Double latitude) { this.latitude = latitude; return this; }
            public WaypointResponseBuilder longitude(Double longitude) { this.longitude = longitude; return this; }
            public WaypointResponseBuilder isStopover(Boolean isStopover) { this.isStopover = isStopover; return this; }

            public WaypointResponse build() {
                var result = new WaypointResponse(id, sequenceOrder, locationName, latitude, longitude, isStopover);
                result.stopPlan = stopPlan;
                return result;
            }
        }
    }

    public static class RideResponse {
        private RoutingDetails routing;
        public RoutingDetails getRouting() { return routing; }
        public void setRouting(RoutingDetails value) { routing=value; }
        private com.ridersync.rides.domain.RideBriefing briefing;
        public void setBriefing(com.ridersync.rides.domain.RideBriefing value) { briefing = value; }
        public com.ridersync.rides.domain.RideBriefing getBriefing() { return briefing; }
        private UUID id;
        private UUID creatorId;
        private String title;
        private String description;
        private String status;
        private String privacy;
        private String joinCode;
        private Double totalDistanceKm;
        private Double estimatedDurationMin;
        private String startLocationName;
        private String endLocationName;
        private String vehicleProfile;
        private String imageUrl;
        private ZonedDateTime scheduledAt;
        private String departureMode;
        private Integer participantCount;
        private List<WaypointResponse> waypoints;
        private ZonedDateTime createdAt;
        private ZonedDateTime updatedAt;

        public RideResponse() {}

        public RideResponse(UUID id, UUID creatorId, String title, String description, String status, String privacy, String joinCode, Double totalDistanceKm, Double estimatedDurationMin, String startLocationName, String endLocationName, String vehicleProfile, String imageUrl, ZonedDateTime scheduledAt, Integer participantCount, List<WaypointResponse> waypoints, ZonedDateTime createdAt, ZonedDateTime updatedAt) {
            this.id = id;
            this.creatorId = creatorId;
            this.title = title;
            this.description = description;
            this.status = status;
            this.privacy = privacy;
            this.joinCode = joinCode;
            this.totalDistanceKm = totalDistanceKm;
            this.estimatedDurationMin = estimatedDurationMin;
            this.startLocationName = startLocationName;
            this.endLocationName = endLocationName;
            this.vehicleProfile = vehicleProfile;
            this.imageUrl = imageUrl;
            this.scheduledAt = scheduledAt;
            this.participantCount = participantCount;
            this.waypoints = waypoints;
            this.createdAt = createdAt;
            this.updatedAt = updatedAt;
        }

        public static RideResponseBuilder builder() { return new RideResponseBuilder(); }

        public UUID getId() { return id; }
        public void setId(UUID id) { this.id = id; }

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

        public String getDepartureMode() { return departureMode; }
        public void setDepartureMode(String value) { this.departureMode = value; }

        public ZonedDateTime getScheduledAt() { return scheduledAt; }
        public void setScheduledAt(ZonedDateTime scheduledAt) { this.scheduledAt = scheduledAt; }

        public Integer getParticipantCount() { return participantCount; }
        public void setParticipantCount(Integer participantCount) { this.participantCount = participantCount; }

        public List<WaypointResponse> getWaypoints() { return waypoints; }
        public void setWaypoints(List<WaypointResponse> waypoints) { this.waypoints = waypoints; }

        public ZonedDateTime getCreatedAt() { return createdAt; }
        public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

        public ZonedDateTime getUpdatedAt() { return updatedAt; }
        public void setUpdatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; }

        public static class RideResponseBuilder {
            private UUID id;
            private UUID creatorId;
            private String title;
            private String description;
            private String status;
            private String privacy;
            private String joinCode;
            private Double totalDistanceKm;
            private Double estimatedDurationMin;
            private String startLocationName;
            private String endLocationName;
            private String vehicleProfile;
            private String imageUrl;
            private ZonedDateTime scheduledAt;
            private Integer participantCount;
            private List<WaypointResponse> waypoints;
            private ZonedDateTime createdAt;
            private ZonedDateTime updatedAt;

            public RideResponseBuilder id(UUID id) { this.id = id; return this; }
            public RideResponseBuilder creatorId(UUID creatorId) { this.creatorId = creatorId; return this; }
            public RideResponseBuilder title(String title) { this.title = title; return this; }
            public RideResponseBuilder description(String description) { this.description = description; return this; }
            public RideResponseBuilder status(String status) { this.status = status; return this; }
            public RideResponseBuilder privacy(String privacy) { this.privacy = privacy; return this; }
            public RideResponseBuilder joinCode(String joinCode) { this.joinCode = joinCode; return this; }
            public RideResponseBuilder totalDistanceKm(Double totalDistanceKm) { this.totalDistanceKm = totalDistanceKm; return this; }
            public RideResponseBuilder estimatedDurationMin(Double estimatedDurationMin) { this.estimatedDurationMin = estimatedDurationMin; return this; }
            public RideResponseBuilder startLocationName(String startLocationName) { this.startLocationName = startLocationName; return this; }
            public RideResponseBuilder endLocationName(String endLocationName) { this.endLocationName = endLocationName; return this; }
            public RideResponseBuilder vehicleProfile(String vehicleProfile) { this.vehicleProfile = vehicleProfile; return this; }
            public RideResponseBuilder imageUrl(String imageUrl) { this.imageUrl = imageUrl; return this; }
            public RideResponseBuilder scheduledAt(ZonedDateTime scheduledAt) { this.scheduledAt = scheduledAt; return this; }
            public RideResponseBuilder participantCount(Integer participantCount) { this.participantCount = participantCount; return this; }
            public RideResponseBuilder waypoints(List<WaypointResponse> waypoints) { this.waypoints = waypoints; return this; }
            public RideResponseBuilder createdAt(ZonedDateTime createdAt) { this.createdAt = createdAt; return this; }
            public RideResponseBuilder updatedAt(ZonedDateTime updatedAt) { this.updatedAt = updatedAt; return this; }

            public RideResponse build() {
                return new RideResponse(id, creatorId, title, description, status, privacy, joinCode, totalDistanceKm, estimatedDurationMin, startLocationName, endLocationName, vehicleProfile, imageUrl, scheduledAt, participantCount, waypoints, createdAt, updatedAt);
            }
        }
    }

    public static class RidePreviewResponse {
        private RoutingDetails routing;
        public RoutingDetails getRouting() { return routing; }
        public void setRouting(RoutingDetails value) { routing=value; }
        private ZonedDateTime scheduledAt;
        private String departureMode, status;
        public ZonedDateTime getScheduledAt() { return scheduledAt; }
        public void setScheduledAt(ZonedDateTime value) { scheduledAt=value; }
        public String getDepartureMode() { return departureMode; }
        public void setDepartureMode(String value) { departureMode=value; }
        public String getStatus() { return status; }
        public void setStatus(String value) { status=value; }
        private com.ridersync.rides.domain.RideBriefing briefing;
        private int participantCount;
        public void setBriefing(com.ridersync.rides.domain.RideBriefing value) { briefing = value; }
        public com.ridersync.rides.domain.RideBriefing getBriefing() { return briefing; }
        public int getParticipantCount() { return participantCount; }
        public void setParticipantCount(int count) { participantCount = count; }
        private UUID id;
        private String title;
        private String description;
        private String startLocationName;
        private String endLocationName;
        private Double totalDistanceKm;
        private List<WaypointResponse> waypoints;

        public RidePreviewResponse(UUID id, String title, String description, String startLocationName, String endLocationName, Double totalDistanceKm, List<WaypointResponse> waypoints) {
            this.id = id;
            this.title = title;
            this.description = description;
            this.startLocationName = startLocationName;
            this.endLocationName = endLocationName;
            this.totalDistanceKm = totalDistanceKm;
            this.waypoints = waypoints;
        }

        public UUID getId() { return id; }
        public String getTitle() { return title; }
        public String getDescription() { return description; }
        public String getStartLocationName() { return startLocationName; }
        public String getEndLocationName() { return endLocationName; }
        public Double getTotalDistanceKm() { return totalDistanceKm; }
        public List<WaypointResponse> getWaypoints() { return waypoints; }
    }

    public static class RideMembershipResponse {
        private Long queuePosition;
        public Long getQueuePosition() { return queuePosition; }
        public void setQueuePosition(Long value) { queuePosition = value; }
        private UUID rideId;
        private UUID userId;
        private String role;
        private String status;
        private boolean member;

        public RideMembershipResponse() {}

        public RideMembershipResponse(UUID rideId, UUID userId, String role, String status, boolean member) {
            this.rideId = rideId;
            this.userId = userId;
            this.role = role;
            this.status = status;
            this.member = member;
        }

        public UUID getRideId() { return rideId; }
        public void setRideId(UUID rideId) { this.rideId = rideId; }

        public UUID getUserId() { return userId; }
        public void setUserId(UUID userId) { this.userId = userId; }

        public String getRole() { return role; }
        public void setRole(String role) { this.role = role; }

        public String getStatus() { return status; }
        public void setStatus(String status) { this.status = status; }

        public boolean isMember() { return member; }
        public void setMember(boolean member) { this.member = member; }
    }

    public static class ParticipantResponse {
        private String avatarUrl;
        public String getAvatarUrl() { return avatarUrl; }
        public void setAvatarUrl(String avatarUrl) { this.avatarUrl = avatarUrl; }
        private UUID id;
        private UUID rideId;
        private UUID userId;
        private String role;
        private String status;
        private ZonedDateTime joinedAt;
        private ZonedDateTime lastSeenAt;
        private String fullName;

        public ParticipantResponse() {}

        public ParticipantResponse(UUID id, UUID rideId, UUID userId, String role, String status, ZonedDateTime joinedAt, ZonedDateTime lastSeenAt, String fullName) {
            this.id = id;
            this.rideId = rideId;
            this.userId = userId;
            this.role = role;
            this.status = status;
            this.joinedAt = joinedAt;
            this.lastSeenAt = lastSeenAt;
            this.fullName = fullName;
        }

        public static ParticipantResponseBuilder builder() { return new ParticipantResponseBuilder(); }

        public UUID getId() { return id; }
        public void setId(UUID id) { this.id = id; }

        public UUID getRideId() { return rideId; }
        public void setRideId(UUID rideId) { this.rideId = rideId; }

        public UUID getUserId() { return userId; }
        public void setUserId(UUID userId) { this.userId = userId; }

        public String getRole() { return role; }
        public void setRole(String role) { this.role = role; }

        public String getStatus() { return status; }
        public void setStatus(String status) { this.status = status; }

        public ZonedDateTime getJoinedAt() { return joinedAt; }
        public void setJoinedAt(ZonedDateTime joinedAt) { this.joinedAt = joinedAt; }

        public String getFullName() { return fullName; }
        public void setFullName(String fullName) { this.fullName = fullName; }

        public ZonedDateTime getLastSeenAt() { return lastSeenAt; }
        public void setLastSeenAt(ZonedDateTime lastSeenAt) { this.lastSeenAt = lastSeenAt; }

        public static class ParticipantResponseBuilder {
            private UUID id;
            private UUID rideId;
            private UUID userId;
            private String role;
            private String status;
            private ZonedDateTime joinedAt;
            private ZonedDateTime lastSeenAt;
            private String fullName;

            public ParticipantResponseBuilder id(UUID id) { this.id = id; return this; }
            public ParticipantResponseBuilder rideId(UUID rideId) { this.rideId = rideId; return this; }
            public ParticipantResponseBuilder userId(UUID userId) { this.userId = userId; return this; }
            public ParticipantResponseBuilder role(String role) { this.role = role; return this; }
            public ParticipantResponseBuilder status(String status) { this.status = status; return this; }
            public ParticipantResponseBuilder joinedAt(ZonedDateTime joinedAt) { this.joinedAt = joinedAt; return this; }
            public ParticipantResponseBuilder lastSeenAt(ZonedDateTime lastSeenAt) { this.lastSeenAt = lastSeenAt; return this; }
            public ParticipantResponseBuilder fullName(String fullName) { this.fullName = fullName; return this; }

            public ParticipantResponse build() {
                return new ParticipantResponse(id, rideId, userId, role, status, joinedAt, lastSeenAt, fullName);
            }
        }
    }

    public static class InvitationResponse {
        private Long queuePosition;
        public Long getQueuePosition() { return queuePosition; }
        public void setQueuePosition(Long value) { queuePosition=value; }
        private UUID id;
        private UUID rideId;
        private String rideTitle;
        private String inviterName;
        private String status;
        private ZonedDateTime invitedAt;

        public InvitationResponse(UUID id, UUID rideId, String rideTitle, String inviterName, String status, ZonedDateTime invitedAt) {
            this.id = id;
            this.rideId = rideId;
            this.rideTitle = rideTitle;
            this.inviterName = inviterName;
            this.status = status;
            this.invitedAt = invitedAt;
        }

        public UUID getId() { return id; }
        public UUID getRideId() { return rideId; }
        public String getRideTitle() { return rideTitle; }
        public String getInviterName() { return inviterName; }
        public String getStatus() { return status; }
        public ZonedDateTime getInvitedAt() { return invitedAt; }
    }
}
