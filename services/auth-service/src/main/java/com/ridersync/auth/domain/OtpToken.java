package com.ridersync.auth.domain;

import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;

import java.time.ZonedDateTime;
import java.util.UUID;

@Entity
@Table(name = "otp_tokens", schema = "auth_schema")
public class OtpToken {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    private UUID id;

    @Column(nullable = false, updatable = false)
    private String email;

    // Hashed OTP (FAANG standard: never store plain text OTPs)
    @Column(name = "hashed_otp", nullable = false)
    private String hashedOtp;

    @Column(name = "expires_at", nullable = false)
    private ZonedDateTime expiresAt;

    @CreationTimestamp
    @Column(name = "created_at", updatable = false)
    private ZonedDateTime createdAt;

    public OtpToken() {}

    public OtpToken(String email, String hashedOtp, ZonedDateTime expiresAt) {
        this.email = email;
        this.hashedOtp = hashedOtp;
        this.expiresAt = expiresAt;
    }

    public UUID getId() { return id; }
    public String getEmail() { return email; }
    public String getHashedOtp() { return hashedOtp; }
    public ZonedDateTime getExpiresAt() { return expiresAt; }
    public ZonedDateTime getCreatedAt() { return createdAt; }

    public boolean isExpired() {
        return ZonedDateTime.now().isAfter(this.expiresAt);
    }
}
