package com.ridersync.rides.security;

import com.auth0.jwt.JWT;
import com.auth0.jwt.algorithms.Algorithm;
import com.auth0.jwt.interfaces.JWTVerifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

/** Verifies disposable tokens for a mocked session authority in service integration tests. */
@Component
public class FixtureSessionTokens {
    private final JWTVerifier verifier;

    public FixtureSessionTokens(@Value("${jwt.secret:${JWT_SECRET:test-only-key-for-session-authority-fixtures}}") String secret) {
        verifier = JWT.require(algorithm(secret)).build();
    }

    public static Algorithm algorithm(String secret) {
        byte[] key = secret.getBytes(StandardCharsets.UTF_8);
        if (key.length < 32) throw new IllegalArgumentException("Fixture signing key is too short");
        if (key.length >= 64) return Algorithm.HMAC512(key);
        if (key.length >= 48) return Algorithm.HMAC384(key);
        return Algorithm.HMAC256(key);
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
