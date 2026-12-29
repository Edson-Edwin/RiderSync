package com.ridersync.rides.security;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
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
    private final JwtTokenProvider provider=new JwtTokenProvider(SECRET);
    @AfterEach void clearSecurity() { SecurityContextHolder.clearContext(); }
    private String token(String subject, String role, long expiry) {
        return Jwts.builder().subject(subject).claim("role",role).expiration(new Date(expiry))
            .signWith(Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8))).compact();
    }
    @Test void completeIdentityRequiresTheSameValidSignatureExpiryAndUser() {
        UUID id=UUID.randomUUID();
        var jwt=token(id.toString(),"ROLE_ADMIN",System.currentTimeMillis()+60000);
        var identity=provider.authenticate(jwt);
        assertEquals(id,identity.userId()); assertEquals("ROLE_ADMIN",identity.role());
        assertNull(provider.authenticate(token(id.toString(),"ROLE_USER",1)));
        assertNull(provider.authenticate(token("invalid-subject","ROLE_USER",System.currentTimeMillis()+60000)));
        assertNull(provider.authenticate("not.a.token"));
        var missingSubject = Jwts.builder().claim("user_id", id.toString())
                .signWith(Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8))).compact();
        assertNull(provider.authenticate(missingSubject));
        var wrong=Jwts.builder().subject(id.toString()).signWith(Keys.hmacShaKeyFor("another-secret-at-least-thirty-two-bytes-long".getBytes(StandardCharsets.UTF_8))).compact();
        assertNull(provider.authenticate(wrong));
    }
    @Test void oneVerifiedIdentityBuildsThePrincipal() throws Exception {
        UUID id=UUID.randomUUID(); var jwt=token(id.toString(),"ROLE_ADMIN",System.currentTimeMillis()+60000);
        var checked=spy(provider);
        var sessions=mock(SessionAuthority.class);
        when(sessions.current(jwt,id)).thenReturn(new SessionAuthority.Current(id,"ROLE_ADMIN"));
        var filter=new JwtAuthenticationFilter(checked,sessions);
        var request=new MockHttpServletRequest(); request.addHeader("Authorization","Bearer "+jwt);
        var response=new MockHttpServletResponse();
        filter.doFilter(request,response,(req,res) -> {
            var principal=SecurityContextHolder.getContext().getAuthentication();
            assertNotNull(principal);
            assertTrue(principal.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN")));
            assertEquals(id,principal.getPrincipal());
        });
        verify(checked,times(1)).authenticate(jwt);
        verify(checked,never()).validateToken(anyString());
        verify(checked,never()).getUserIdFromToken(anyString());
        verify(checked,never()).getRoleFromToken(anyString());
    }
    @Test void signedTokenCannotReplayPrivateRideAfterRevocationOrDuringAuthorityOutage() throws Exception {
        UUID id=UUID.randomUUID(); String jwt=token(id.toString(),"ROLE_ADMIN",System.currentTimeMillis()+60000);
        var sessions=mock(SessionAuthority.class);
        when(sessions.current(jwt,id)).thenReturn(null).thenThrow(new org.springframework.web.client.ResourceAccessException("offline"));
        var filter=new JwtAuthenticationFilter(provider,sessions);
        for(int status: new int[]{401,503}) {
            var request=new MockHttpServletRequest("POST", "/api/v1/rides");
            request.addHeader("Authorization","Bearer "+jwt);
            request.addHeader("Idempotency-Key", UUID.randomUUID().toString());
            var response=new MockHttpServletResponse();
            filter.doFilter(request,response,(req,res)->fail("revoked or unverified session reached handler"));
            assertEquals(status,response.getStatus());
        }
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
            var authority=new SessionAuthority("http://127.0.0.1:"+server.getAddress().getPort(), java.util.Optional.empty());
            assertEquals(new SessionAuthority.Current(id,"ROLE_USER"),authority.current("allowed",id));
            assertNull(authority.current("revoked",id));
            assertThrows(org.springframework.web.client.RestClientException.class,()->authority.current("redirect",id));
            assertFalse(forwarded.get());
        } finally { server.stop(0); }
    }

    @Test void sharedParserDoesNotMixConcurrentUsers() throws Exception {
        try (var pool=java.util.concurrent.Executors.newFixedThreadPool(4)) {
            var pending=new java.util.ArrayList<java.util.concurrent.Future<?>>();
            for (int i=0;i<40;i++) {
                UUID id=UUID.randomUUID(); String jwt=token(id.toString(),"ROLE_USER",System.currentTimeMillis()+60000);
                pending.add(pool.submit(() -> assertEquals(id,provider.authenticate(jwt).userId())));
            }
            for (var request:pending) request.get(10,java.util.concurrent.TimeUnit.SECONDS);
        }
    }
}
