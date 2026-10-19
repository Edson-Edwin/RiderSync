package com.ridersync.auth.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "refresh_tokens", schema = "auth_schema")
public class RefreshToken {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;
    @Column(name="last_used_at", nullable=false)
    private ZonedDateTime lastUsedAt = ZonedDateTime.now();
    public ZonedDateTime getLastUsedAt() { return lastUsedAt; }
    public void setLastUsedAt(ZonedDateTime value) { lastUsedAt = value; }

    @Column(nullable = false, unique = true)
    private String token;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "ip_address")
    private String ipAddress;

    @Column(name = "user_agent", columnDefinition = "TEXT")
    private String userAgent;

    @Column(name = "expires_at", nullable = false)
    private ZonedDateTime expiresAt;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    public RefreshToken() {}

    public RefreshToken(String token, UUID userId, ZonedDateTime expiresAt, String ipAddress, String userAgent) {
        this.token = token;
        this.userId = userId;
        this.expiresAt = expiresAt;
        this.ipAddress = ipAddress;
        this.userAgent = userAgent;
    }

    public UUID getId() { return id; }
    public String getToken() { return token; }
    public UUID getUserId() { return userId; }
    public ZonedDateTime getExpiresAt() { return expiresAt; }
    public ZonedDateTime getCreatedAt() { return createdAt; }
    public String getIpAddress() { return ipAddress; }
    public String getUserAgent() { return userAgent; }

    public void setToken(String token) { this.token = token; }
    public void setUserId(UUID userId) { this.userId = userId; }
    public void setExpiresAt(ZonedDateTime expiresAt) { this.expiresAt = expiresAt; }
    public void setIpAddress(String ipAddress) { this.ipAddress = ipAddress; }
    public void setUserAgent(String userAgent) { this.userAgent = userAgent; }
}
