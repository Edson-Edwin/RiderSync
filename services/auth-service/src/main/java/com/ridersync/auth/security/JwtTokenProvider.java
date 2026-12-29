package com.ridersync.auth.security;

import com.auth0.jwt.JWT;
import com.auth0.jwt.interfaces.DecodedJWT;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.Date;
import java.util.UUID;

@Component
public class JwtTokenProvider {

    private final AccessTokenKeys keys;
    private final long expirationMs;

    @Autowired
    public JwtTokenProvider(@Value("${jwt.secret:}") String legacy,
            @Value("${jwt.expiration-ms:600000}") long expirationMs,
            @Value("${JWT_SIGNING_PRIVATE_KEY:}") String signer,
            @Value("${JWT_SIGNING_PRIVATE_KEY_FILE:}") String signerFile,
            @Value("${JWT_VERIFICATION_KEYS:}") String trusted,
            @Value("${JWT_VERIFICATION_KEYS_FILE:}") String trustedFile) {
        this.keys = new AccessTokenKeys(legacy, AccessTokenKeys.value(signer, signerFile),
                AccessTokenKeys.value(trusted, trustedFile));
        this.expirationMs = expirationMs;
    }

    public JwtTokenProvider(String secret, long expirationMs) {
        this(secret, expirationMs, "", "", "", "");
    }

    public String generateToken(UUID userId, String email, String role) {
        Date now = new Date();
        Date expiryDate = new Date(now.getTime() + expirationMs);

        var builder = JWT.create()
                .withJWTId(UUID.randomUUID().toString())
                .withSubject(userId.toString())
                .withClaim("email", email)
                .withClaim("role", role)
                .withIssuedAt(now)
                .withExpiresAt(expiryDate);
        if (keys.keyId != null) builder.withKeyId(keys.keyId);
        return builder.sign(keys.signer);
    }

    public record Identity(UUID userId, String role) {}

    // Verify the signature once, then derive the complete principal from these claims.
    public Identity authenticate(String token) {
        try {
            DecodedJWT claims = keys.verify(token);
            String subject = claims.getSubject();
            return new Identity(UUID.fromString(subject), claims.getClaim("role").asString());
        } catch (RuntimeException invalid) {
            return null;
        }
    }

    public UUID getUserIdFromToken(String token) {
        DecodedJWT claims = keys.verify(token);

        return UUID.fromString(claims.getSubject());
    }

    public String getRoleFromToken(String token) {
        DecodedJWT claims = keys.verify(token);

        return claims.getClaim("role").asString();
    }

    public long getRemainingExpirationMs(String token) {
        try {
            DecodedJWT claims = keys.verify(token);
            long diff = claims.getExpiresAt().getTime() - System.currentTimeMillis();
            return diff > 0 ? diff : 0;
        } catch (RuntimeException invalid) {
            return 0;
        }
    }

    public boolean validateToken(String token) {
        try {
            keys.verify(token);
            return true;
        } catch (RuntimeException invalid) {
            return false;
        }
    }
}
