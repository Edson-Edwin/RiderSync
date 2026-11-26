package com.ridersync.auth.security;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SigningRotationTest {
    private static String publicKey(KeyPair key) {
        return Base64.getEncoder().encodeToString(key.getPublic().getEncoded());
    }
    private static JwtTokenProvider issuer(KeyPair key, String ring, String legacy) {
        return new JwtTokenProvider(legacy, 60000, Base64.getEncoder().encodeToString(key.getPrivate().getEncoded()), "", ring, "");
    }

    @Test void overlapThenRetireWithoutChangingExistingClients() throws Exception {
        var generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        var a = generator.generateKeyPair();
        var b = generator.generateKeyPair();
        var user = UUID.randomUUID();
        String old = "fixture-legacy-session-secret-at-least-32-bytes";
        var legacy = new JwtTokenProvider(old, 60000).generateToken(user, "fixture@example.invalid", "ROLE_USER");
        var initial = issuer(a, publicKey(a), old);
        var first = initial.generateToken(user, "fixture@example.invalid", "ROLE_USER");
        String ring = publicKey(a) + "," + publicKey(b);
        var rotation = issuer(b, ring, old);
        var second = rotation.generateToken(user, "fixture@example.invalid", "ROLE_USER");
        assertEquals(user, rotation.authenticate(legacy).userId());
        assertEquals(user, rotation.authenticate(first).userId());
        assertEquals(user, issuer(a,ring,old).authenticate(second).userId());
        var retired = issuer(b, publicKey(b), "");
        assertNull(retired.authenticate(first));
        assertNull(retired.authenticate(legacy));
        assertEquals(user, retired.authenticate(second).userId());
        assertThrows(IllegalStateException.class, () -> issuer(a,publicKey(b),""));
    }
}
