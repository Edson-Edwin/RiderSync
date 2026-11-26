package com.ridersync.rides.security;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;

import static org.junit.jupiter.api.Assertions.*;

class OptionalRideAuthenticationTest {
    private static final String SECRET = "local-ride-session-secret-at-least-32-characters";
    private static final UUID USER = UUID.fromString("550e8400-e29b-41d4-a716-446655440000");
    private final SessionAuthority sessions=org.mockito.Mockito.mock(SessionAuthority.class);
    private final JwtAuthenticationFilter filter = new JwtAuthenticationFilter(sessions);
    @org.junit.jupiter.api.BeforeEach void activeSession() {
        org.mockito.Mockito.when(sessions.current(org.mockito.ArgumentMatchers.anyString())).thenAnswer(call -> {
            var id = new FixtureSessionTokens(SECRET).authenticate(call.getArgument(0));
            return id == null ? null : new SessionAuthority.Current(id.userId(),"ROLE_USER");
        });
    }

    @AfterEach void clearAuthentication() {
        SecurityContextHolder.clearContext();
    }

    private String token(String secret, Instant expiry) {
        return Jwts.builder().subject(USER.toString()).expiration(Date.from(expiry))
                .signWith(Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8))).compact();
    }

    private void rejects(String authorization) throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/v1/rides");
        request.addHeader("Authorization", authorization);
        var response = new MockHttpServletResponse();
        var chain = new MockFilterChain();
        filter.doFilter(request, response, chain);
        assertEquals(401, response.getStatus());
        assertNull(chain.getRequest(), "Expired credentials must not reach personalized public handlers");
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test void anonymousPublicRideReadRemainsAllowed() throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/v1/rides");
        var response = new MockHttpServletResponse();
        var chain = new MockFilterChain();
        filter.doFilter(request, response, chain);
        assertEquals(200, response.getStatus());
        assertSame(request, chain.getRequest());
        assertNull(SecurityContextHolder.getContext().getAuthentication());
    }

    @Test void validSessionPreservesPersonalizedIdentity() throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/v1/rides");
        request.addHeader("Authorization", "Bearer " + token(SECRET, Instant.now().plusSeconds(3600)));
        var response = new MockHttpServletResponse();
        var chain = new MockFilterChain();
        filter.doFilter(request, response, chain);
        assertEquals(200, response.getStatus());
        assertSame(request, chain.getRequest());
        assertEquals(USER, SecurityContextHolder.getContext().getAuthentication().getPrincipal());
    }

    @Test void expiredAccessTokenTriggersClientRefresh() throws Exception {
        rejects("Bearer " + token(SECRET, Instant.now().minusSeconds(60)));
    }

    @Test void invalidSignatureCannotBecomeAnonymous() throws Exception {
        rejects("Bearer " + token("different-local-secret-at-least-32-characters", Instant.now().plusSeconds(3600)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "Bearer ", "Bearer invalid", "Basic abc", "bearer invalid"})
    void malformedSuppliedCredentialsAreRejected(String header) throws Exception {
        rejects(header);
    }
}
