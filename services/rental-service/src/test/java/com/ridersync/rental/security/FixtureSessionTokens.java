package com.ridersync.rental.security;

import com.auth0.jwt.JWT;
import com.auth0.jwt.algorithms.Algorithm;
import com.auth0.jwt.interfaces.JWTVerifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;

/** Issues and verifies disposable tokens for the mocked session authority in integration tests. */
@Component
public class FixtureSessionTokens {
    private final Algorithm algorithm;
    private final JWTVerifier verifier;

    public FixtureSessionTokens(@Value("${jwt.secret:${JWT_SECRET:test-only-key-for-session-authority-fixtures}}") String secret) {
        byte[] key = secret.getBytes(StandardCharsets.UTF_8);
        if (key.length < 32) throw new IllegalArgumentException("Fixture key must have at least 32 bytes");
        algorithm = key.length >= 64 ? Algorithm.HMAC512(key)
                : key.length >= 48 ? Algorithm.HMAC384(key) : Algorithm.HMAC256(key);
        verifier = JWT.require(algorithm).build();
    }

    public String issue(UUID userId, String role) {
        return JWT.create().withSubject(userId.toString()).withClaim("role", role)
                .withExpiresAt(Instant.now().plusSeconds(60)).sign(algorithm);
    }

    public record Identity(UUID userId, String role) {}

    public Identity authenticate(String token) {
        try {
            var claims = verifier.verify(token);
            if (claims.getExpiresAt() == null) return null;
            return new Identity(UUID.fromString(claims.getSubject()), claims.getClaim("role").asString());
        } catch (RuntimeException invalid) {
            return null;
        }
    }
}
