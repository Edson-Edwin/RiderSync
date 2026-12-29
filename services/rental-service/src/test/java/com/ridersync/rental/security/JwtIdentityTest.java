package com.ridersync.rental.security;

import com.auth0.jwt.JWT;
import com.auth0.jwt.algorithms.Algorithm;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.AfterEach;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class JwtIdentityTest {
    private static final String SECRET="performance-test-secret-at-least-thirty-two-bytes";
    @AfterEach void clearSecurity() { SecurityContextHolder.clearContext(); }
    private String token(String subject, String role, long expiry) {
        return JWT.create().withSubject(subject).withClaim("role", role).withExpiresAt(new Date(expiry))
                .sign(Algorithm.HMAC384(SECRET));
    }
    @Test void fixtureRejectsExpiredMalformedOrMissingExpiryTokens() {
        var fixture = new FixtureSessionTokens(SECRET);
        UUID id = UUID.randomUUID();
        assertEquals(new FixtureSessionTokens.Identity(id, "ROLE_ADMIN"),
                fixture.authenticate(fixture.issue(id, "ROLE_ADMIN")));
        assertNull(fixture.authenticate(token(id.toString(), "ROLE_ADMIN", System.currentTimeMillis() - 60000)));
        assertNull(fixture.authenticate(JWT.create().withSubject(id.toString()).sign(Algorithm.HMAC384(SECRET))));
        assertNull(fixture.authenticate("invalid"));
    }

    @Test void oneVerifiedIdentityBuildsThePrincipal() throws Exception {
        UUID id=UUID.randomUUID(); var jwt=token(id.toString(),"ROLE_ADMIN",System.currentTimeMillis()+60000);
        var sessions=mock(SessionAuthority.class);
        when(sessions.current(jwt)).thenReturn(new SessionAuthority.Current(id,"ROLE_ADMIN"));
        var filter=new JwtAuthenticationFilter(sessions);
        var request=new MockHttpServletRequest(); request.addHeader("Authorization","Bearer "+jwt);
        var response=new MockHttpServletResponse();
        filter.doFilter(request,response,(req,res) -> {
            var principal=SecurityContextHolder.getContext().getAuthentication();
            assertNotNull(principal);
            assertTrue(principal.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN")));
            assertEquals(id,principal.getPrincipal());
        });
        verify(sessions).current(jwt);
    }
    @Test void signedTokenCannotReachAProtectedHandlerAfterRevocationOrDuringAuthorityOutage() throws Exception {
        UUID id=UUID.randomUUID(); String jwt=token(id.toString(),"ROLE_ADMIN",System.currentTimeMillis()+60000);
        var sessions=mock(SessionAuthority.class);
        when(sessions.current(jwt)).thenReturn(null).thenThrow(new org.springframework.web.client.ResourceAccessException("offline"));
        var filter=new JwtAuthenticationFilter(sessions);
        for(int status: new int[]{401,503}) {
            var request=new MockHttpServletRequest(); request.addHeader("Authorization","Bearer "+jwt);
            var response=new MockHttpServletResponse();
            filter.doFilter(request,response,(req,res)->fail("revoked or unverified session reached handler"));
            assertEquals(status,response.getStatus());
        }
    }

    @Test void authorityRequiresTrustedTransportForRemoteOrigins() {
        assertThrows(IllegalArgumentException.class, () -> new SessionAuthority("http://public.example.invalid"));
        assertDoesNotThrow(() -> new SessionAuthority("https://auth.example.invalid"));
    }

    @Test void authorityReadsTheHttpWireIdentityAndRejectsAnExpiredSession() throws Exception {
        UUID id=UUID.randomUUID();
        var server=com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1",0),0);
        var forwarded=new java.util.concurrent.atomic.AtomicBoolean();
        server.createContext("/redirect-target",exchange->{forwarded.set(true);exchange.sendResponseHeaders(204,-1);exchange.close();});
        server.createContext("/api/v1/auth/session-identity",exchange->{
            if("Bearer allowed".equals(exchange.getRequestHeaders().getFirst("Authorization"))) {
                var bytes=("{\"user_id\":\""+id+"\",\"role\":\"ROLE_USER\"}").getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type","application/json");
                exchange.sendResponseHeaders(200,bytes.length);
                exchange.getResponseBody().write(bytes);
            } else if ("Bearer redirect".equals(exchange.getRequestHeaders().getFirst("Authorization"))) {
                exchange.getResponseHeaders().set("Location","/redirect-target");
                exchange.sendResponseHeaders(302,-1);
            } else exchange.sendResponseHeaders(401,-1);
            exchange.close();
        });
        server.start();
        try {
            var authority=new SessionAuthority("http://127.0.0.1:"+server.getAddress().getPort());
            assertEquals(new SessionAuthority.Current(id,"ROLE_USER"),authority.current("allowed"));
            assertNull(authority.current("revoked"));
            assertThrows(org.springframework.web.client.RestClientException.class,()->authority.current("redirect"));
            assertFalse(forwarded.get());
        } finally { server.stop(0); }
    }

}
