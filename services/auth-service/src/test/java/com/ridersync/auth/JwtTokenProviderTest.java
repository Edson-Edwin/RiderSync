package com.ridersync.auth;

import com.ridersync.auth.security.JwtTokenProvider;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

public class JwtTokenProviderTest {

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
