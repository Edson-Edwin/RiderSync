package com.ridersync.rental.security;

import io.jsonwebtoken.JwtParser;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** Verifies disposable tokens for a mocked session authority in service integration tests. */
@Component
public class FixtureSessionTokens {
    private final JwtParser parser;

    public FixtureSessionTokens(@Value("${jwt.secret:${JWT_SECRET:test-only-key-for-session-authority-fixtures}}") String secret) {
        parser = Jwts.parser().verifyWith(Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8))).build();
    }

    public record Identity(UUID userId, String role) {}

    public Identity authenticate(String token) {
        try {
            var claims = parser.parseSignedClaims(token).getPayload();
            if (claims.getExpiration() == null) return null;
            return new Identity(UUID.fromString(claims.getSubject()), claims.get("role", String.class));
        } catch (RuntimeException invalid) {
            return null;
        }
    }
}
