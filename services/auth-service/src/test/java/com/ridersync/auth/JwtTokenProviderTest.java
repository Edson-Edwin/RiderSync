package com.ridersync.auth;

import com.ridersync.auth.security.JwtTokenProvider;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

public class JwtTokenProviderTest {

    @Test
    void rapidSignInsHaveIndependentRevocationKeys() {
        var provider = new JwtTokenProvider("synthetic-test-key-at-least-thirty-two-bytes", 600000);
        var rider = UUID.randomUUID();
        var tokens = new java.util.HashSet<String>();
        for (int i = 0; i < 8; i++) {
            assertTrue(tokens.add(provider.generateToken(rider, "rider@example.invalid", "ROLE_USER")));
        }
    }

    @Test
    public void testTokenGenerationAndValidation() {
        String secret = "roadsync-secret-key-change-in-production-min-32-chars-long";
        long expirationMs = 3600000;
        JwtTokenProvider tokenProvider = new JwtTokenProvider(secret, expirationMs);

        UUID userId = UUID.randomUUID();
        String email = "rider@example.com";

        String token = tokenProvider.generateToken(userId, email, "ROLE_USER");
        assertNotNull(token);

        assertTrue(tokenProvider.validateToken(token));
        assertEquals(userId, tokenProvider.getUserIdFromToken(token));
    }
}
