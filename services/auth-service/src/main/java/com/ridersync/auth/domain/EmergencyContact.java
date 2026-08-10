package com.ridersync.auth.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "emergency_contacts", schema = "auth_schema")
public class EmergencyContact {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(nullable = false)
    private String name;

    private String relationship;

    @Column(name = "phone_number", nullable = false)
    private String phoneNumber;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    public EmergencyContact() {}

    public EmergencyContact(UUID id, UUID userId, String name, String relationship, String phoneNumber, ZonedDateTime createdAt) {
        this.id = id;
        this.userId = userId;
        this.name = name;
        this.relationship = relationship;
        this.phoneNumber = phoneNumber;
        this.createdAt = createdAt;
    }

    public static EmergencyContactBuilder builder() {
        return new EmergencyContactBuilder();
    }

    public UUID getId() { return id; }
    public void setId(UUID id) { this.id = id; }

    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }

    public String getName() { return name; }
    public void setName(String name) { this.name = name; }

    public String getRelationship() { return relationship; }
    public void setRelationship(String relationship) { this.relationship = relationship; }

    public String getPhoneNumber() { return phoneNumber; }
    public void setPhoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; }

    public ZonedDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(ZonedDateTime createdAt) { this.createdAt = createdAt; }

    public static class EmergencyContactBuilder {
        private UUID id;
        private UUID userId;
        private String name;
        private String relationship;
        private String phoneNumber;
        private ZonedDateTime createdAt;

        public EmergencyContactBuilder id(UUID id) { this.id = id; return this; }
        public EmergencyContactBuilder userId(UUID userId) { this.userId = userId; return this; }
        public EmergencyContactBuilder name(String name) { this.name = name; return this; }
        public EmergencyContactBuilder relationship(String relationship) { this.relationship = relationship; return this; }
        public EmergencyContactBuilder phoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; return this; }
        public EmergencyContactBuilder createdAt(ZonedDateTime createdAt) { this.createdAt = createdAt; return this; }

        public EmergencyContact build() {
            return new EmergencyContact(id, userId, name, relationship, phoneNumber, createdAt);
        }
    }
}
