package com.ridersync.rides.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

@Component
public class JwtTokenProvider {

    private final SecretKey key;
    private final io.jsonwebtoken.JwtParser parser;

    public JwtTokenProvider(@Value("${jwt.secret}") String secret) {
        if (secret == null || secret.isBlank()) {
            throw new IllegalStateException("JWT_SECRET environment variable must be set");
        }
        if (secret.getBytes(java.nio.charset.StandardCharsets.UTF_8).length < 32) {
            throw new IllegalStateException("JWT_SECRET must be at least 32 bytes long");
        }
        this.key = Keys.hmacShaKeyFor(secret.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        this.parser = Jwts.parser().verifyWith(key).build();
    }

    public record Identity(UUID userId, String role) {}

    public Identity authenticate(String token) {
        try {
            Claims claims = parser.parseSignedClaims(token).getPayload();
            String subject = claims.getSubject();
            // Auth-issued access tokens identify the account through the signed subject.
            return new Identity(UUID.fromString(subject), claims.get("role", String.class));
        } catch (RuntimeException invalid) {
            return null;
        }
    }

    public UUID getUserIdFromToken(String token) {
        Claims claims = parser.parseSignedClaims(token)
                .getPayload();

        String sub = claims.getSubject();
        if (sub == null) {
            sub = claims.get("user_id", String.class);
        }
        return UUID.fromString(sub);
    }

    public String getRoleFromToken(String token) {
        Claims claims = parser.parseSignedClaims(token)
                .getPayload();
        return claims.get("role", String.class);
    }

    public boolean validateToken(String token) {
        try {
            parser.parseSignedClaims(token);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
