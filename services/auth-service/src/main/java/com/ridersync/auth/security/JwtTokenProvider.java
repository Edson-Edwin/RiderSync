package com.ridersync.auth.security;

import io.jsonwebtoken.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.security.PrivateKey;

import java.util.Date;
import java.util.UUID;

@Component
public class JwtTokenProvider {

    private final AccessTokenKeys keys;
    private final io.jsonwebtoken.JwtParser parser;
    private final long expirationMs;

    @Autowired
    public JwtTokenProvider(@Value("${jwt.secret:}") String legacy,
            @Value("${jwt.expiration-ms:600000}") long expirationMs,
            @Value("${JWT_SIGNING_PRIVATE_KEY:}") String signer,
            @Value("${JWT_SIGNING_PRIVATE_KEY_FILE:}") String signerFile,
            @Value("${JWT_VERIFICATION_KEYS:}") String trusted,
            @Value("${JWT_VERIFICATION_KEYS_FILE:}") String trustedFile) {
        if (legacy != null && !legacy.isBlank() && legacy.getBytes(java.nio.charset.StandardCharsets.UTF_8).length < 32)
            throw new IllegalStateException("Legacy JWT secret requires at least 32 bytes");
        this.keys = new AccessTokenKeys(legacy, AccessTokenKeys.value(signer, signerFile),
                AccessTokenKeys.value(trusted, trustedFile));
        this.parser = keys.parser;
        this.expirationMs = expirationMs;
    }

    public JwtTokenProvider(String secret, long expirationMs) {
        this(secret, expirationMs, "", "", "", "");
    }

    public String generateToken(UUID userId, String email, String role) {
        Date now = new Date();
        Date expiryDate = new Date(now.getTime() + expirationMs);

        var builder = Jwts.builder()
                .id(UUID.randomUUID().toString())
                .subject(userId.toString())
                .claim("email", email)
                .claim("role", role)
                .issuedAt(now)
                .expiration(expiryDate);
        if (keys.keyId != null)
            return builder.header().keyId(keys.keyId).and().signWith((PrivateKey) keys.signer, Jwts.SIG.RS256).compact();
        return builder.signWith(keys.signer).compact();
    }

    private Claims verifiedClaims(String token) {
        var claims = parser.parseSignedClaims(token).getPayload();
        if (claims.getExpiration() == null) throw new JwtException("Missing token expiry");
        return claims;
    }

    public record Identity(UUID userId, String role) {}

    // Verify the signature once, then derive the complete principal from these claims.
    public Identity authenticate(String token) {
        try {
            Claims claims = verifiedClaims(token);
            String subject = claims.getSubject();
            return new Identity(UUID.fromString(subject), claims.get("role", String.class));
        } catch (RuntimeException invalid) {
            return null;
        }
    }

    public UUID getUserIdFromToken(String token) {
        Claims claims = verifiedClaims(token);

        return UUID.fromString(claims.getSubject());
    }

    public String getRoleFromToken(String token) {
        Claims claims = verifiedClaims(token);

        return claims.get("role", String.class);
    }

    public long getRemainingExpirationMs(String token) {
        try {
            Claims claims = verifiedClaims(token);
            long diff = claims.getExpiration().getTime() - new Date().getTime();
            return diff > 0 ? diff : 0;
        } catch (JwtException e) {
            return 0;
        }
    }

    public boolean validateToken(String token) {
        try {
            verifiedClaims(token);
            return true;
        } catch (JwtException | IllegalArgumentException e) {
            return false;
        }
    }
}
