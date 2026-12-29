package com.ridersync.auth.security;

import com.auth0.jwt.JWT;
import com.auth0.jwt.algorithms.Algorithm;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.AfterEach;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import java.util.Date;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class JwtIdentityTest {
    private static final String SECRET="performance-test-secret-at-least-thirty-two-bytes";
    private final JwtTokenProvider provider=new JwtTokenProvider(SECRET,60000);
    @AfterEach void clearSecurity() { SecurityContextHolder.clearContext(); }
    private String token(String subject, String role, long expiry) {
        return JWT.create().withSubject(subject).withClaim("role",role).withExpiresAt(new Date(expiry))
            .sign(Algorithm.HMAC256(SECRET));
    }
    @Test void completeIdentityRequiresTheSameValidSignatureExpiryAndUser() {
        UUID id=UUID.randomUUID();
        var jwt=token(id.toString(),"ROLE_ADMIN",System.currentTimeMillis()+60000);
        var identity=provider.authenticate(jwt);
        assertEquals(id,identity.userId()); assertEquals("ROLE_ADMIN",identity.role());
        assertNull(provider.authenticate(token(id.toString(),"ROLE_USER",1)));
        assertNull(provider.authenticate(token("invalid-subject","ROLE_USER",System.currentTimeMillis()+60000)));
        assertNull(provider.authenticate("not.a.token"));
        var wrong=JWT.create().withSubject(id.toString()).withExpiresAt(new Date(System.currentTimeMillis()+60000))
            .sign(Algorithm.HMAC256("another-secret-at-least-thirty-two-bytes-long"));
        assertNull(provider.authenticate(wrong));
    }
    @Test void requireExpiryAndRejectMalformedInput() {
        var noExpiry = JWT.create().withSubject(UUID.randomUUID().toString()).sign(Algorithm.HMAC256(SECRET));
        for (String invalid : new String[] {null, "", "invalid", noExpiry}) {
            assertNull(provider.authenticate(invalid));
            assertFalse(provider.validateToken(invalid));
            assertEquals(0, provider.getRemainingExpirationMs(invalid));
        }
    }

    @Test void legacySigningPreservesKeyLengthsAndRejectsKeyIds() {
        assertThrows(IllegalStateException.class, () -> new JwtTokenProvider("s".repeat(31), 60000));
        for (int size : new int[] {32, 48, 64}) {
            String secret = "s".repeat(size);
            var issuer = new JwtTokenProvider(secret, 60000);
            var user = UUID.randomUUID();
            String token = issuer.generateToken(user, "fixture@example.invalid", "ROLE_USER");
            assertEquals("HS" + (size * 8), JWT.decode(token).getAlgorithm());
            assertNull(JWT.decode(token).getKeyId());
            assertEquals(user, issuer.authenticate(token).userId());
            var keyed = JWT.create().withKeyId("unexpected").withSubject(user.toString())
                    .withExpiresAt(new Date(System.currentTimeMillis() + 60000)).sign(Algorithm.HMAC256(secret));
            assertFalse(issuer.validateToken(keyed));
        }
    }

    @Test void oneVerifiedIdentityBuildsThePrincipal() throws Exception {
        UUID id=UUID.randomUUID(); var jwt=token(id.toString(),"ROLE_ADMIN",System.currentTimeMillis()+60000);
        var checked=spy(provider);
        var blacklist=mock(com.ridersync.auth.service.TokenBlacklistService.class);
        var users=mock(com.ridersync.auth.repository.UserRepository.class);
        var user=com.ridersync.auth.domain.User.builder().id(id).role("ROLE_ADMIN").isActive(true).build();
        when(users.findById(id)).thenReturn(java.util.Optional.of(user));
        var filter=new JwtAuthenticationFilter(checked,blacklist,users);
        var request=new MockHttpServletRequest(); request.addHeader("Authorization","Bearer "+jwt);
        var response=new MockHttpServletResponse();
        filter.doFilter(request,response,(req,res) -> {
            var principal=SecurityContextHolder.getContext().getAuthentication();
            assertNotNull(principal);
            assertTrue(principal.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN")));
            assertEquals(id,((com.ridersync.auth.domain.User)principal.getPrincipal()).getId());
        });
        verify(checked,times(1)).authenticate(jwt);
        verify(checked,never()).validateToken(anyString());
        verify(checked,never()).getUserIdFromToken(anyString());
        verify(checked,never()).getRoleFromToken(anyString());
        SecurityContextHolder.clearContext(); when(blacklist.isBlacklisted(jwt)).thenReturn(true);
        var blocked=new MockHttpServletResponse();
        filter.doFilter(request,blocked,(req,res) -> fail("A revoked token must not reach the API"));
        assertEquals(401,blocked.getStatus());
    }
    @Test void deletedAndDisabledAccountsCannotReuseAnUnexpiredAdminToken() throws Exception {
        UUID id=UUID.randomUUID(); String jwt=token(id.toString(),"ROLE_ADMIN",System.currentTimeMillis()+60000);
        var users=mock(com.ridersync.auth.repository.UserRepository.class);
        var filter=new JwtAuthenticationFilter(provider,mock(com.ridersync.auth.service.TokenBlacklistService.class),users);
        var request=new MockHttpServletRequest(); request.addHeader("Authorization","Bearer "+jwt);
        for(var account:java.util.List.of(java.util.Optional.<com.ridersync.auth.domain.User>empty(),
                java.util.Optional.of(com.ridersync.auth.domain.User.builder().id(id).isActive(false).build()))) {
            when(users.findById(id)).thenReturn(account);
            var response=new MockHttpServletResponse();
            filter.doFilter(request,response,(req,res)->fail("Deleted and disabled accounts must be rejected"));
            assertEquals(401,response.getStatus());
        }
    }
    @Test void aDeletedAccountsSavedTokenDoesNotPreventSigningInAgain() throws Exception {
        var users=mock(com.ridersync.auth.repository.UserRepository.class);
        var filter=new JwtAuthenticationFilter(provider,mock(com.ridersync.auth.service.TokenBlacklistService.class),users);
        var request=new MockHttpServletRequest("POST","/api/v1/auth/login");
        request.addHeader("Authorization","Bearer "+token(UUID.randomUUID().toString(),"ROLE_USER",System.currentTimeMillis()+60000));
        var calls=new java.util.concurrent.atomic.AtomicInteger();
        filter.doFilter(request,new MockHttpServletResponse(),(req,res)->calls.incrementAndGet());
        assertEquals(1,calls.get()); verifyNoInteractions(users);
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
