package com.ridersync.auth.security;

import io.jsonwebtoken.*;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.UUID;

@Component
public class JwtTokenProvider {

    private final SecretKey key;
    private final io.jsonwebtoken.JwtParser parser;
    private final long expirationMs;

    public JwtTokenProvider(
            @Value("${jwt.secret}") String secret,
            @Value("${jwt.expiration-ms:600000}") long expirationMs) {
        if (secret == null || secret.isBlank()) {
            throw new IllegalStateException("JWT_SECRET environment variable must be set");
        }
        if (secret.getBytes(StandardCharsets.UTF_8).length < 32) {
            throw new IllegalStateException("JWT_SECRET must be at least 32 bytes long");
        }
        this.key = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
        this.parser = Jwts.parser().verifyWith(key).build();
        this.expirationMs = expirationMs;
    }


    public String generateToken(UUID userId, String email, String role) {
        Date now = new Date();
        Date expiryDate = new Date(now.getTime() + expirationMs);

        return Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(userId.toString())
                .claim("email", email)
                .claim("role", role)
                .issuedAt(now)
                .expiration(expiryDate)
                .signWith(key)
                .compact();
    }

    public record Identity(UUID userId, String role) {}

    // Verify the signature once, then derive the complete principal from these claims.
    public Identity authenticate(String token) {
        try {
            Claims claims = parser.parseSignedClaims(token).getPayload();
            String subject = claims.getSubject();
            return new Identity(UUID.fromString(subject), claims.get("role", String.class));
        } catch (RuntimeException invalid) {
            return null;
        }
    }

    public UUID getUserIdFromToken(String token) {
        Claims claims = parser.parseSignedClaims(token)
                .getPayload();

        return UUID.fromString(claims.getSubject());
    }

    public String getRoleFromToken(String token) {
        Claims claims = parser.parseSignedClaims(token)
                .getPayload();

        return claims.get("role", String.class);
    }

    public long getRemainingExpirationMs(String token) {
        try {
            Claims claims = parser.parseSignedClaims(token)
                    .getPayload();
            long diff = claims.getExpiration().getTime() - new Date().getTime();
            return diff > 0 ? diff : 0;
        } catch (JwtException e) {
            return 0;
        }
    }

    public boolean validateToken(String token) {
        try {
            parser.parseSignedClaims(token);
            return true;
        } catch (JwtException | IllegalArgumentException e) {
            return false;
        }
    }
}
