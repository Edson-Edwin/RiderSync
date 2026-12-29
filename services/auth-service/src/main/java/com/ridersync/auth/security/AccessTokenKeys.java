package com.ridersync.auth.security;

import com.auth0.jwt.JWT;
import com.auth0.jwt.algorithms.Algorithm;
import com.auth0.jwt.exceptions.JWTVerificationException;
import com.auth0.jwt.interfaces.DecodedJWT;
import com.auth0.jwt.interfaces.JWTVerifier;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.interfaces.RSAPrivateCrtKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.RSAPublicKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

/** Auth alone receives the private signing key. The key ID is the SHA-256 of its public SPKI. */
final class AccessTokenKeys {
    final Algorithm signer;
    final String keyId;
    private final Map<String, JWTVerifier> rsaById = new HashMap<>();
    private final Map<String, JWTVerifier> legacyByAlgorithm = new HashMap<>();

    AccessTokenKeys(String legacy, String signingKey, String verificationKeys) {
        Algorithm legacySigner = null;
        if (legacy != null && !legacy.isBlank()) {
            byte[] secret = legacy.getBytes(StandardCharsets.UTF_8);
            if (secret.length < 32) throw new IllegalStateException("Legacy JWT secret requires at least 32 bytes");
            // Preserve the previous issuer's key-length selection and minimum key sizes.
            legacySigner = addLegacy(Algorithm.HMAC256(secret));
            if (secret.length >= 48) legacySigner = addLegacy(Algorithm.HMAC384(secret));
            if (secret.length >= 64) legacySigner = addLegacy(Algorithm.HMAC512(secret));
        }
        try {
            var factory = KeyFactory.getInstance("RSA");
            if (!verificationKeys.isBlank()) {
                for (String encoded : verificationKeys.split(",", -1)) {
                    var publicKey = (RSAPublicKey) factory.generatePublic(new X509EncodedKeySpec(
                            Base64.getDecoder().decode(encoded.trim())));
                    if (publicKey.getModulus().bitLength() < 2048) throw new IllegalArgumentException();
                    rsaById.put(id(publicKey), verifier(Algorithm.RSA256(publicKey, null)));
                }
            }
            if (signingKey.isBlank()) {
                if (legacySigner == null) throw new IllegalArgumentException();
                signer = legacySigner;
                keyId = null;
            } else {
                var privateKey = (RSAPrivateCrtKey) factory.generatePrivate(new PKCS8EncodedKeySpec(
                        Base64.getDecoder().decode(signingKey.trim())));
                var publicKey = (RSAPublicKey) factory.generatePublic(new RSAPublicKeySpec(
                        privateKey.getModulus(), privateKey.getPublicExponent()));
                keyId = id(publicKey);
                if (!rsaById.containsKey(keyId)) throw new IllegalArgumentException();
                signer = Algorithm.RSA256(publicKey, privateKey);
            }
        } catch (GeneralSecurityException | RuntimeException invalid) {
            throw new IllegalStateException("Configure the Auth signing key and its matching RSA verification keys");
        }
    }

    private Algorithm addLegacy(Algorithm algorithm) {
        legacyByAlgorithm.put(algorithm.getName(), verifier(algorithm));
        return algorithm;
    }

    private static JWTVerifier verifier(Algorithm algorithm) {
        return JWT.require(algorithm).withClaimPresence("exp").build();
    }

    DecodedJWT verify(String token) {
        // The unverified header selects only a preconfigured verifier. That verifier
        // checks the signature, pinned algorithm and time claims before identity use.
        DecodedJWT decoded = JWT.decode(token);
        JWTVerifier verifier = "RS256".equals(decoded.getAlgorithm())
                ? rsaById.get(decoded.getKeyId())
                : decoded.getHeaderClaim("kid").isMissing() ? legacyByAlgorithm.get(decoded.getAlgorithm()) : null;
        if (verifier == null || !decoded.getHeaderClaim("crit").isMissing())
            throw new JWTVerificationException("Unrecognized session signing key or header");
        DecodedJWT verified = verifier.verify(decoded);
        if (verified.getExpiresAt() == null) throw new JWTVerificationException("Missing token expiry");
        return verified;
    }

    static String value(String configured, String file) {
        if (configured != null && !configured.isBlank()) return configured.trim();
        if (file == null || file.isBlank()) return "";
        try { return Files.readString(Path.of(file), StandardCharsets.US_ASCII).trim(); }
        catch (IOException e) { throw new IllegalStateException("Cannot read session key file"); }
    }

    private static String id(RSAPublicKey key) throws GeneralSecurityException {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(key.getEncoded()));
    }
}
