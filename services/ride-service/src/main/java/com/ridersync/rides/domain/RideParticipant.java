package com.ridersync.rides.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "ride_participants", schema = "rides_schema", uniqueConstraints = {
        @UniqueConstraint(columnNames = {"ride_id", "user_id"})
})
public class RideParticipant {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @Column(name = "ride_id", nullable = false)
    private UUID rideId;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    private String role = "RIDER";

    private String status = "ACCEPTED";

    @Column(name = "invited_by")
    private UUID invitedBy;

    @Column(name = "invited_at")
    private ZonedDateTime invitedAt;

    @Column(name = "last_seen_at")
    private ZonedDateTime lastSeenAt;

    @CreationTimestamp
    @Column(name = "joined_at", updatable = false)
    private ZonedDateTime joinedAt;

    public RideParticipant() {}

    public RideParticipant(UUID id, UUID rideId, UUID userId, String role, String status, ZonedDateTime joinedAt, ZonedDateTime lastSeenAt) {
        this.id = id;
        this.rideId = rideId;
        this.userId = userId;
        this.role = role != null ? role : "RIDER";
        this.status = status != null ? status : "ACCEPTED";
        this.joinedAt = joinedAt;
        this.lastSeenAt = lastSeenAt;
    }

    public static RideParticipantBuilder builder() { return new RideParticipantBuilder(); }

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

    public UUID getInvitedBy() { return invitedBy; }
    public ZonedDateTime getInvitedAt() { return invitedAt; }

    public void recordInvitation(UUID inviter, ZonedDateTime sentAt) {
        this.invitedBy = inviter;
        this.invitedAt = sentAt;
    }

    public ZonedDateTime getLastSeenAt() { return lastSeenAt; }
    public void setLastSeenAt(ZonedDateTime lastSeenAt) { this.lastSeenAt = lastSeenAt; }

    public static class RideParticipantBuilder {
        private UUID id;
        private UUID rideId;
        private UUID userId;
        private String role = "RIDER";
        private String status = "ACCEPTED";
        private ZonedDateTime joinedAt;
        private ZonedDateTime lastSeenAt;

        public RideParticipantBuilder id(UUID id) { this.id = id; return this; }
        public RideParticipantBuilder rideId(UUID rideId) { this.rideId = rideId; return this; }
        public RideParticipantBuilder userId(UUID userId) { this.userId = userId; return this; }
        public RideParticipantBuilder role(String role) { this.role = role; return this; }
        public RideParticipantBuilder status(String status) { this.status = status; return this; }
        public RideParticipantBuilder joinedAt(ZonedDateTime joinedAt) { this.joinedAt = joinedAt; return this; }
        public RideParticipantBuilder lastSeenAt(ZonedDateTime lastSeenAt) { this.lastSeenAt = lastSeenAt; return this; }

        public RideParticipant build() {
            return new RideParticipant(id, rideId, userId, role, status, joinedAt, lastSeenAt);
        }
    }
}
